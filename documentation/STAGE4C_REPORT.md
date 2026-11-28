# Stage 4C 实现报告：Matrix 融合与视觉优化

> 日期：2026-11-28
> 状态：**已实现、实测并通过人工视觉验收（2026-11-28）**
> 范围：Matrix 模式下**直接**解构与重组；退出 Matrix 再解构仅保留为回退路径，不再作为默认流程。
> 计划：`documentation/STAGE4_INTEGRATION_PLAN.md`（第二轮深化版）

## 1. 修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/dissolve-material.js` | 修改 | `NOISE_GLSL` 改为导出，供 Matrix Shader 复用同一阈值函数 |
| `src/matrix-effect.js` | 修改 | Fragment 注入 `s4b_release` 判定，新增 `uDissolve / uTotalHeight` uniform 与 `setDissolve()` API |
| `src/particle-system.js` | 修改 | 接收 matrix 实例、同步 `setDissolve(progress)`、`uHideFacade` 过滤幕墙类别粒子 |
| `src/main-stage4.js` | 修改 | 传入 matrix；演出期间锁定 `M` 模式切换 |
| `documentation/STAGE4C_REPORT.md` | 新增 | 本报告 |
| `reports/STAGE4C_TEST_REPORT.md` | 新增 | 测试报告 |
| `screenshots/stage4c-01..03.jpg` | 新增 | Matrix 解构三阶段截图 |

**未修改**：`src/burj-generator-stage2-final.js`、`index-stage2-test.html`、`index-stage3.html`、`src/main-stage2-test.js`、`src/main-stage3.js`、冻结标签 `stage2-baseline`。

## 2. 公共 API 变化

- `matrix.setDissolve(value)` 新增：与建筑共用的溶解进度，驱动字符随建筑局部消失。
- 粒子系统新增构造参数 `matrix`：传入 Stage 3 矩阵模块实例。
- 其余 4A/4B API 保持不变。

## 3. 实现说明

### 3.1 Matrix 字符随建筑同步消失

- `dissolve-material.js` 导出 `NOISE_GLSL`，Matrix Fragment Shader 直接复用，保证**同一阈值函数**。
- Matrix 叠加几何是沿法线外移 0.25 m 的副本；判定时用 `vWorldPos - vNormalW * 0.25` 还原原表面坐标，与建筑/粒子的阈值空间一致。
- `uDissolve` 由粒子系统 `update()` 用同一个 `uProgress` 驱动；实测 progress 0.909 时 `matrix.uDissolve = 0.909`，严格同步。
- 重组后 `uDissolve` 归零，字符原样恢复，Matrix 仍保持激活（无需退出）。

### 3.2 幕墙粒子可见性协调

- Matrix 模式隐藏整个幕墙 Group；粒子中类别 3–6（glass / podiumGlass / louvre / fin）通过 `uHideFacade` 在 Fragment 中 discard，**不会因解构而无故变成可见粒子**。
- 实测 `uHideFacade = 1`（Matrix 激活），Day 模式下为 0。

### 3.3 模式切换锁定

- 演出期间（`state !== 'INTACT'`）忽略 `M` 键，避免与溶解/粒子争抢材质和可见性；实测演出中派发 `m` 事件后 `matrix.active` 不变。
- 演出结束或 `cancel()` 后恢复切换能力。

### 3.4 资源与所有权

- Matrix 私有 uniform / geometry / material / atlas 仍归矩阵模块；粒子系统只通过 `setDissolve()` 写入进度，**不直接修改私有资源**。
- 建筑材质克隆与恢复沿用 4B；阴影在 Matrix 下本已关闭，恢复逻辑不冲突。

## 4. 实测摘要

- Matrix 保持激活（`exposure=0.18`）完成完整解构→重组，`matrix.active` 全程 true。
- 字符随建筑上半部先消失，粒子从同一边界释放；重组后字符恢复。
- `matrixDissolve` 与 progress 同步（0.909 vs 0.909），重组后归零。
- `uHideFacade=1`，幕墙类别粒子隐藏。
- 演出期间 `M` 键被忽略。
- 10 次演出循环：geometries 20→20、textures 7→7，无资源增长；`dispose()` 幂等。
- 控制台无错误/警告；Stage 2 / 3 / 4 入口回归正常。
- 截图：`screenshots/stage4c-01..03.jpg`（Matrix 完整 / 50% 溶解 / 粒子态）。

## 5. 已知问题 / 限制

1. Matrix 字符随溶解消失，但**不随粒子一起飘走**——字符在溶解边界处直接 discard，这是当前设计的取舍；若要字符跟随粒子，需要额外的字符粒子化方案（未在本阶段范围）。
2. `uHideFacade` 只过滤类别 3–6；trim（类别 7）与 entrances（8）在 Matrix 下本来就没有主体可见，其粒子仍可能可见，视觉上属于“隐藏构件的碎片”，可接受。
3. HUD 每 0.25 s 更新，快速 `setProgress()` 截图时状态文本可能滞后一帧。
4. 标准化 FPS 与长时性能未做正式基准。

## 6. 运行与操作

```powershell
python -m http.server 8080
```

打开 <http://localhost:8080/index-stage4.html>，按 `M` 进入 Matrix，再按 `P` 直接在 Matrix 下解构；`R` / `C` 重组或取消。演出期间 `M` 被锁定。

## 7. 结论与下一阶段

Stage 4C 目标“Matrix 模式下直接解构与重组”已达成；退出 Matrix 再解构仅作为回退路径保留。已通过人工视觉验收。

后续（Stage 5，未批准）：Day / Night / Geometry / Matrix 四模式整合与演出。
