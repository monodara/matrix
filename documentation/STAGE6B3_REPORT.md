# Stage 6B.3 实现报告：Particle System 通用化

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-29
> 授权：Stage 6B.3 及必要的小范围跨模块契约修正；未实施 Stage 6B.4、ModeController/AppShell/WorldShell 迁移或第二栋真实地标。
> 本阶段提交：前置修正 `0c40d6a`，主体 `9192a6f`；历史提交见 `reports/STAGE6B3_TEST_REPORT.md` §11。

## 1. 实施前源码审计（实际文件与行号，实施前版本）

| 文件:行 | 实际行为 | 结论 |
|---|---|---|
| `src/particle-system.js:34-36` | `WEIGHTS/MIN_QUOTAS/MAX_RATIOS` 为 9 类 Burj 构件常量 | 需按能力配置 |
| `:137-215` | `sampleGeometry` 施加传入的 `matrixWorld`；旧调用 `:433` 传 `generator.group.matrixWorld` | 世界坐标假设 |
| `:218-279` | `sampleInstanced` 直接读 `instanceMatrix` 平移列，注释 `:261` 明确“generator.group 无变换” | 平移/旋转后会错位 |
| `:289` | `totalHeight = generator.data.totalHeight || 828` | 高度回退硬编码 |
| `:344` | `createDissolveController({scene,generator,renderer})`，未传 building | 溶解未用 Building Local |
| `:361-364` | 用 `releaseThreshold([x,y,z], totalHeight)` 烘焙 `aRelease` | 与世界 Y/828 绑定 |
| `:379` | `boundingSphere = Sphere((0,414,0),1600)` | Burj 固定包围球 |
| `:392-396` | Points 加入 scene，`visible=false` | 不跟随建筑 root |
| `:400-408` | 演出开始只设 `points.visible=true` | INTACT 返回不复位 |
| `:541` + `:568` | INTACT 时只 `dissolve.reset()`，`setProgress(0)` 仍 `points.visible=true` | 已复现的 60,000 点无效提交 |
| `src/dissolve-material.js:91-208` | `createDissolveController` 直接写 `sun.castShadow`，世界坐标阈值（6B.2 已改） | 6B.2 已提供令牌与阈值描述 |
| `src/matrix-effect.js` | 6B.2 使用 `s4b_release_ex`，但外移 0.25 m 的坐标参与阈值 | 需分离原始表面坐标 |
| `src/visibility-controller.js:9-27` | 只有 mode/debug 两个标志 | 演出隐藏建筑需要与两者独立 |
| `src/particle-utils.js:46-59` | `Uint32` 稳定 ID 为类别+序号，无建筑命名空间 | 跨建筑全局 ID 会冲突 |

未依据历史报告假定行为；以上均来自本轮实际源码阅读。

## 2. 修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/particle-system.js` | **重写** | Building Local 采样、共享阈值、root 矩阵跟随、演出提交量修复、命名空间 ID、资源统计 |
| `src/visibility-controller.js` | 修改 | 新增 `showVisible` 第三标志；演出隐藏建筑 root 不影响粒子 |
| `src/matrix-effect.js` | 修改 | 新增 `aSurfacePos` 原始坐标 attribute 与 `setDissolveOptions()`；阈值不再使用 0.25 m 显示坐标 |
| `test/project-structure.test.mjs` | 修改 | 新增 6B.3 源码守卫 |
| `test/stage6a-baseline.test.mjs` / `test/stage6a-world-contract.test.mjs` | 修改 | 按锁分级放开授权模块；新增三标志可见性测试 |
| `screenshots/stage6b3-01..04.jpg` | 新增 | Day/Matrix 固定条件演出、双实例粒子截图 |
| `documentation/STAGE6B3_REPORT.md`、`reports/STAGE6B3_TEST_REPORT.md` | 新增 | 本报告与测试报告 |

**未修改**：Generator、冻结基线、Stage 1–5 入口、ModeController、AppShell、WorldShell。

## 3. 坐标契约

- Geometry Local → Building Local：`relative = inverse(root.matrixWorld) * mesh.matrixWorld`；实例几何再乘 `instanceMatrix`。
- 粒子 `position`/`normal`/`aScatter` 均为 Building Local；Points 仍在 scene 下，但每帧 `points.matrix.copy(root.matrixWorld)`，因此跟随建筑移动且隐藏 root 不隐藏粒子。
- 只支持平移与绕 Y 旋转；建筑整体缩放仍由 `normalizePlacement` 拒绝。
- 采样缺失/空几何时只使用真实采样到的粒子数（`setDrawRange(0, sink.cursor)`），不再用虚假点补齐。
- 非 Burj 建筑缺可选类别时，将对应权重/配额/上限置 0；必需表面仍可工作。

## 4. 共享阈值与三层同步

- 粒子使用 `dissolve.getThresholdDescriptor()` + `releaseThreshold()`；不再维护独立近似算法。
- 建筑材质、Matrix 字符、粒子释放共用 `height/baseY/seed/noiseScale/heightWeight/noiseWeight`。
- Matrix 外移 0.25 m 只用于显示；新增 `aSurfacePos` 保存外移前坐标，Shader 用 `vSurfacePos` 计算阈值，避免显示偏移影响释放边界。
- `progress=0`：完整态，`aRelease` 均大于 0，粒子 discard；`progress=1`：全部应溶解区域释放，建筑 root 被隐藏但 Points 保持可见。
- `matrixEffect.setDissolveOptions()` 使同建筑的 Matrix 与粒子配置一致。

## 5. 提交量缺陷修复

| 状态 | 修复后行为 |
|---|---|
| 初始 INTACT | `Points.visible=false`，`drawRange.count=0`，提交 0 点 |
| DISINTEGRATING | 正常提交粒子；建筑按阈值溶解 |
| PARTICLES | 粒子正常提交；`visibility.setShowVisible(false)` 只隐藏建筑几何，不隐藏粒子 |
| REASSEMBLING | 进度回落即恢复建筑提交 |
| INTACT（重组/Cancel） | 材质原样恢复，`progress=0`，`Points.visible=false`，提交 0 点 |
| 缓冲区 | 保留 typed arrays 与 GPU buffer，下次演出不重新采样 |

`visibility` 三标志为 `modeVisible && debugVisible && showVisible`；不会隐藏场地、其他建筑或 Non-溶解对象。

## 6. 多实例与 ID

- 每栋独立 Particle System、typed arrays、uniforms、progress/state、uTime、seed、采样结果、dissolve 控制器。
- `instanceId` 与粒子局部 ID 分离；`getGlobalId(index)` 返回 `instanceId:category:localIndex`，避免跨建筑冲突。
- 稳定 ID 仍为 `Uint32Array`（非 Float32），同一建筑/配置/seed 可重复。
- 删除 A 只释放 A 的 Points/geometry/material/dissolve；B 的粒子、材质、root 均不受影响。

## 7. 实测摘要

- **56/56 Node 测试通过**；importmap 与 `git diff --check` 通过。
- 正常主循环：Day 初始 0 points；解构中 60,000 points；完全粒子态建筑隐藏（triangles 从 752,402 降至 1,194）且粒子 60,000；重组/Cancel 后 0 points。
- 固定条件 Day/Matrix 解构 50% 截图与 Stage 4/5 视觉一致（详见测试报告像素差）。
- CPU/GLSL 10,000 点：平均误差 0.00139、P95 0.00197、P99 0.00228、最大 0.23195；57/10,000 点差值 >0.01，源于 Float32/GLSL hash 极少数点的精度差异；输出受 8-bit render target 量化限制（1/255）。
- 平移 1000 m + 绕 Y 旋转 90° 的两个 mock 实例：粒子位置有限、局部范围正确、矩阵跟随 root；baseY 20 正确。
- 20 次解构/重组后 geometries/textures/programs 不变（22/7/30）；反向、取消、中途 dispose、初始化失败清理均通过。
- Stage 2/3/4/5 入口回归通过，零 console 错误；Stage 1 `KNOWN_FAIL` 保留。

## 8. 已知风险 / 延期

- CPU/GLSL 少量点精度差异（已量化）；未实现浮点 render target 的替代方案。
- 完全粒子态隐藏建筑几何会改变 renderer.info 统计，但视觉与 dissolve discard 等价；已截图记录。
- 未实现世界级 LOD、完整实例化 Bounds、Planar/UV 完善、世界阴影调度、第二栋真实建筑。
- Stage 6B.4 及 ModeController/AppShell/WorldShell 迁移未授权。

## 9. 结论

Stage 6B.3 达成：粒子系统迁移到 Building Local、共享阈值、多实例隔离、提交量缺陷修复；旧入口视觉与资源统计回归通过。等待人工验收，不进入 Stage 6B.4。
