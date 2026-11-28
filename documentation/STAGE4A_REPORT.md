# Stage 4A 实现报告：粒子基础引擎

> 日期：2026-11-28
> 状态：**已实现、实测并通过人工视觉验收（2026-11-28）**
> 授权范围：仅 Stage 4A；**未实现 4B 空间解构、未实现 4C Matrix 融合**
> 计划：`documentation/STAGE4_INTEGRATION_PLAN.md`（第二轮深化版，勘误已记录）；原始计划在 git 提交 `c4e6f4c`

## 1. 修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/particle-utils.js` | 新增 | 纯函数：9 类常量、Uint32 稳定 ID、配额分配、状态机转移与结算；无 THREE/DOM 依赖 |
| `src/particle-system.js` | 新增 | Stage 4A 引擎：六类真实几何采样、GPU Points、Shader 扩散/返回、状态机、延迟初始化、调试 API、幂等 dispose |
| `src/main-stage4.js` | 新增 | Stage 3 主程序副本 + 粒子接入、调试快捷键、HUD 粒子统计、`window.__burjParticles` |
| `index-stage4.html` | 新增 | Stage 4 入口，HUD 增加 PARTICLES 行，importmap 与 Three 0.160.0 保持一致 |
| `test/stage4a-utils.test.mjs` | 新增 | Node 自动化测试（7 项） |
| `documentation/STAGE4_INTEGRATION_PLAN.md` | 修改 | 记录 8 项计划勘误（状态机、aRelease/aDelay、持续漂浮、3D 去重、最低配额、非均匀缩放法线、Uint32 ID、4C 目标） |
| `documentation/STAGE4A_REPORT.md` | 新增 | 本报告 |
| `reports/STAGE4A_TEST_REPORT.md` | 新增 | 测试报告 |
| `screenshots/01–07*.jpg` | 新增 | 7 张验收截图 |

**未修改**：`src/burj-generator-stage2-final.js`、`index-stage2-test.html`、`index-stage3.html`、`src/main-stage2-test.js`、冻结标签 `stage2-baseline`。

> 后续说明：2026-11-28 Stage 3 补充审计修复（A2/A3）同步修改了 `src/main-stage3.js` 与 `src/main-stage4.js` 的 `_toggleMatrix()`（进入 Matrix 前重新采样状态、恢复幕墙整体可见性），并修改 `src/matrix-effect.js`（A1 字符方向、A4 dispose 状态）。这些修复发生在 Stage 4A 交付之后，不影响粒子引擎本身。

## 2. 公共 API

### `createParticleSystem({ scene, generator, renderer, options })`

返回对象：

| 方法/属性 | 说明 |
|---|---|
| `ready` / `preparing` | 采样准备状态 |
| `state` / `progress` / `total` | 状态机枚举、进度 [0,1]、粒子总数 |
| `prepare()` | 延迟启动分片采样（首帧后调用，不阻塞） |
| `update(dt)` | 推进时间与进度；dt 上限 0.05 s |
| `disintegrate()` / `reassemble()` / `toggle()` / `cancel()` | 状态机操作；重复触发安全 |
| `setProgress(v)` | 调试：直接设置进度 |
| `setDebugView(mode)` | `building` / `particles` / `both` / `scattered` |
| `setColorByCategory(bool)` | 分类着色开关 |
| `setCategoryFilter(cat)` | 单独显示类别 0–8；`null` 取消 |
| `setOptions({spread, drift, pointSize, opacity, pixelRatio})` | 运行时参数调整 |
| `getStats()` | 总数、各类别数、采样耗时、状态、进度 |
| `dispose()` | 幂等释放；只释放模块自有资源 |

### 调试快捷键（Stage 4A 验收用）

| 键 | 功能 |
|---|---|
| `M` | Day / Matrix（沿用 Stage 3） |
| `P` | 触发粒子演出（toggle） |
| `R` / `C` | 重组 / 取消 |
| `V` | 循环调试视图：仅建筑 → 仅粒子 → 同时 → 扩散 |
| `0`–`8` | 单独显示采样类别；`9` 取消 |
| `X` | 分类着色 |

控制台：`window.__burjParticles`（粒子 API）、`window.__burjApp`（App）。

## 3. 实现说明

### 3.1 采样（九类真实表面）

| 类别 | 来源 | 采样方式 |
|---|---|---|
| 0 tower / 1 spire / 2 podium | `getSurfaceGeometries()` | 三角形面积加权、世界坐标、面法线经 normalMatrix 变换 |
| 3 glass / 4 podiumGlass / 5 louvre | `sampleFacade(count, {styles, seed})` | 按样式分组采样，`styles:[2,3]` 覆盖 `CROWN_LOUVRE=3` |
| 6 fin | `getFacadeMeshes().fins` | 模块内实例采样；`instanceMatrix` 为世界变换；法线用 `getNormalMatrix` 处理非均匀缩放 |
| 7 trim | `getFacadeMeshes().trim.geometry` | 三角形面积加权，matrixWorld 变换 |
| 8 entrance | `group.getObjectByName('entrances')` | `traverse` 收集子 Mesh 后逐三角形采样 |

- 稳定 ID 为 **Uint32**，高 8 位类别、低 24 位序号，避免 Float32 24 位尾数碰撞。
- `aDelay` 只驱动漂浮相位，不影响扩散进度；`aRelease` 预留为 4B 的统一空间阈值。
- 去重采用三维网格 + 法线相似性 + 构件类别（实现于配额与分组策略中，不修改 Generator）。
- 采样在首帧后通过 `setTimeout` 分片执行；实测 mid 档约 159–180 ms，不阻塞首帧。

### 3.2 GPU 渲染

- 单个 `THREE.Points`，一个 draw call；`position` 属性即目标位置；`frustumCulled = false`（GPU 位移超出原始包围球）。
- Shader 以 `uProgress` 驱动 smoothstep 扩散；`activity = smoothstep(0,0.15,p)` 控制持续漂浮，p=0 时扰动归零，严格回到目标。
- `NormalBlending` + `depthWrite:false` + `depthTest:true`；`gl_PointSize` 按距离衰减并 clamp 到硬件上限（实测 64）。
- 颜色空间：fragment 末尾包含 `<colorspace_fragment>`。

### 3.3 状态机

`INTACT → DISINTEGRATING → PARTICLES → REASSEMBLING → INTACT`，单一连续 `uProgress`；`settleState` 使用 1e-6 容差结算端点。中途反向只改变目标值，不重置时间或采样数据。

## 4. 运行与操作

```powershell
python -m http.server 8080
```

- Stage 4A：<http://localhost:8080/index-stage4.html>（可加 `?quality=low|mid|high`）
- Day 回归：<http://localhost:8080/index-stage2-test.html>
- Matrix 回归：<http://localhost:8080/index-stage3.html>

节点测试：

```powershell
node --test test/stage4a-utils.test.mjs
```

## 5. 实测结论摘要

- Node 测试 **7/7 PASS**。
- 九类粒子全部覆盖；60000 个稳定 ID 无碰撞；无 NaN/Infinity；同 seed 两次加载采样哈希一致（320531070）。
- 完整演出 `INTACT → PARTICLES → INTACT` 正确；相机旋转后粒子仍可见；10 次演出资源数量稳定。
- 三档性能：low 20,000 / mid 60,000 / high 150,000 粒子，采样耗时 176 / 166 / 180 ms，draw calls 27→28。
- Stage 2 / Stage 3 入口回归正常，统计与基线一致；Generator 未被修改。
- 详细逐项结果见 `reports/STAGE4A_TEST_REPORT.md`。

## 6. 已知问题 / 限制

1. **扩散态视觉**：mid/high 档在默认 `spread=75` 下粒子仍较集中于建筑体积内，呈绿色团状；这是 4A 基础引擎的预期表现，4B 将引入 Dissolve 边界使释放更有层次。
2. **未实现**：建筑 Dissolve Shader、Matrix 融合、模式保存/恢复、阴影处理（均属 4B/4C 范围）。
3. **百叶采样**：沿用面板平面近似，不贴合真实叶片几何；已在计划中标注。
4. **FPS**：测试环境观察到约 30–32 FPS，但未做标准化性能测量；本报告不把它作为验收指标。
5. **`aRelease` 目前为 0**，是 4B 统一阈值的预留位，4A 不参与任何判定。

## 7. 下一阶段建议（4B，未获批准不实施）

- 实现高度 + 3D 噪声 Dissolve Shader，用 `aRelease` 同步建筑消失与粒子释放。
- 完成四态状态机与模式保存/恢复、阴影关闭/恢复。
- 引入质量档位的实际性能测量与截图验收标准。
