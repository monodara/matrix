# Stage 4B 实现报告：空间解构与重组

> 日期：2026-11-28
> 状态：**已实现、实测并通过人工视觉验收（2026-11-28）**
> 授权范围：仅 Stage 4B。**未实现 4C Matrix 融合**（4C 目标仍是 Matrix 下直接解构与重组）。
> 计划：`documentation/STAGE4_INTEGRATION_PLAN.md`（第二轮深化版）

## 1. 修改文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/dissolve-material.js` | 新增 | CPU/GPU 共用 3D value noise 与释放阈值、建筑材质克隆与 `onBeforeCompile` 注入、阴影协调 |
| `src/particle-system.js` | 修改 | `aRelease` 真实阈值、粒子 Shader 按阈值释放、接入溶解控制器、完整状态机、`getProgress()` / `setQuality()` |
| `src/main-stage4.js` | **未改** | 4B 无 UI/接入改动；A2/A3 模式状态修复已在上一轮完成 |
| `documentation/STAGE4B_REPORT.md` | 新增 | 本报告 |
| `reports/STAGE4B_TEST_REPORT.md` | 新增 | 测试报告 |
| `screenshots/stage4b-01..06.jpg` | 新增 | 溶解过程六个阶段截图 |

**未修改**：`src/burj-generator-stage2-final.js`、`index-stage2-test.html`、`index-stage3.html`、`src/main-stage2-test.js`、`src/main-stage3.js`、冻结标签 `stage2-baseline`。

## 2. 公共 API（在 4A 基础上新增）

| 方法 | 说明 |
|---|---|
| `getProgress()` | 返回当前统一进度 [0,1] |
| `setQuality(level)` | `low`/`mid`/`high`，调整点尺寸/漂移/散布（缓冲区粒子数在 4A 初始化时固定） |

原有 `disintegrate()` / `reassemble()` / `toggle()` / `cancel()` / `setProgress()` / `setOptions()` / `setDebugView()` / `getStats()` / `dispose()` 全部保留。

## 3. 实现说明

### 3.1 统一释放阈值 `aRelease`

- CPU 与 GLSL 逐行对应的 3D value noise + 高度权重（**从上往下解构**）：
  `release = clamp(((totalHeight - worldY) / totalHeight) * 0.75 + noise3D(worldPos * 0.03) * 0.25, 0, 1)`
  高度越高阈值越小，尖塔/塔冠先溶解；实测四个高度带平均阈值 0.816（底部）→ 0.588 → 0.423 → 0.254（顶部）。
- 建筑片元：`if (uDissolve > s4b_release(vS4bWorld, height)) discard;`
- 粒子：预烘焙 `aRelease`；`local = clamp((uProgress - aRelease)/(1 - aRelease), 0, 1)`，`local<=0` 时 fragment discard。
- 两者由**同一个 `uProgress`** 驱动，保证“建筑局部消失 ↔ 对应粒子释放”同步。实测 60,000 个 `aRelease` 分布 min 0.017 / max 0.92 / avg 0.349，无 NaN。

### 3.2 材质克隆与恢复

- 遍历 `generator.group` 的 17 个 Mesh（含 tower/podium 多材质数组、InstancedMesh、entrances 子 Mesh）。
- 每个材质 `clone()` 后注入 `onBeforeCompile`；原材质引用保存在控制器中。
- InstancedMesh 分支用 `modelMatrix * instanceMatrix * vec4(transformed,1)` 计算世界坐标；法线不参与溶解判定。
- 回到 INTACT 时逐 Mesh 设回原材质引用，克隆材质保留复用而非反复重建；`dispose()` 时统一释放。
- 共享材质（glass/podiumGlass、fins/trim）未被修改，只克隆引用。

### 3.3 阴影协调

- 进入解构：`sunLight.castShadow = false`。
- 回到 INTACT：恢复原 `castShadow` 并设 `renderer.shadowMap.needsUpdate = true`。

### 3.4 解构后飘散（用户反馈）

完全粒子态不再停留在建筑轮廓内：粒子沿世界 Y 轴持续向上飘走，同时从建筑轴向外径向扩散，并随距离逐渐淡出。

- `uFloatTime` 只在演出期间累加，重组时归零，保证回到目标无残留。
- `uFloatSpeed=60 m/s`、`uFloatMax=480 m`（**淡出距离**，飘到该距离时 alpha 归零）、`uRadialSpread=140 m`，均可通过 `setOptions()` 调整。
- 径向扩散在 5 秒内**渐进**完成，避免瞬间形成圆环；`drift` 只保留水平分量；`aScatter` 的 Y 分量取绝对值，**只向上半空间扩散**；上升持续，透明度随距离线性降到 0，**粒子最终完全消失，不再飘在空中**。
- 实测完全粒子态 0/1.5/3/4.5/6/7.5 秒绿色像素：20,753 → 20,920 → 16,980 → 10,643 → 2,074 → **0**，逐步淡出直至消失；重组后状态回到 INTACT。

### 3.5 状态机

沿用 `particle-utils.js` 的 `transitionFor` / `settleState`（4A 已通过测试），新增：
- 进入 DISINTEGRATING 时启动无阴影并应用克隆材质；
- 每帧用同一 progress 同时驱动 `uProgress` 与 `uDissolve`；
- settle 到 INTACT 时恢复材质与阴影；
- `setProgress()` 调试接口同样驱动溶解，便于逐帧验收。

## 4. 实测摘要

- 溶解 25% / 50% / 75% / 100% 的绿色粒子像素：0 → 8,054 → 18,460 → 22,097 → 22,640，随进度递增。
- 材质：解构时 17/17 被克隆；重组后 17/17 恢复原引用。
- 阴影：解构中 `false`，重组后 `true`。
- 完整演出 `INTACT → PARTICLES → INTACT` 正确；中途反向最大单帧跳变 0.0227（连续无跳变）。
- 10 次循环后 geometries 17→17、textures 6→6，无资源增长；`dispose()` 幂等无异常。
- 控制台无错误/警告；`node --check` 与 4A 单元测试 7/7 通过。
- Stage 2 / Stage 3 入口回归正常（751,208 / 1,149,369）。

详细逐项数据见 `reports/STAGE4B_TEST_REPORT.md`。

## 5. 已知问题 / 限制

1. **Matrix 模式未融合**：4B 只在 Day 模式下解构；Matrix 下直接解构与重组属于 4C，未实现。
2. **完全粒子态过于集中（用户反馈，已调整）**：原参数 `spread=75 / drift=6` 使 60,000 个点叠加成实心绿柱。已改为 `spread=300 / drift=18`，并让粒子释放后点尺寸 ×0.5、透明度 ×0.65，形成分散点云。更新后截图见 `screenshots/stage4b-05-particles.jpg`。4C 仍可优化边界发光与噪声尺度。
3. **HUD 状态滞后**：HUD 每 0.25 s 更新，快速 `setProgress()` 截图时显示的是上一状态；不影响实际渲染。
4. **`setQuality` 不改粒子数**：缓冲区在 4A 初始化时固定，档位只调视觉参数。
5. **共享材质的克隆**：每个 Mesh 独立克隆，program 数量增加；已在 10 次循环中确认无持续增长。

## 6. 运行与操作

```powershell
python -m http.server 8080
```

打开 <http://localhost:8080/index-stage4.html>，按 `P` 演出、`R` 重组、`C` 取消；控制台 `window.__burjParticles.setProgress(0.5)` 可手动定位溶解阶段。

## 7. 下一阶段建议（4C，未获批准不实施）

- Matrix 叠加 Shader 注入同一 `aRelease / uDissolve`，实现字符随建筑局部消失。
- 移除“退出 Matrix 再解构”的临时回退，达成 4C 最终目标。
- 调整溶解边界发光与噪声尺度，提升“局部消失”可读性。
