# Stage 4 接入计划：粒子解构与重组（PROPOSED）

> 状态：**PROPOSED，等待用户批准**。本文只包含只读审计结论、方案与测试计划；**尚未写入任何 Stage 4 实现代码**。
> 编写日期：2026-11-28
> 依据：`AGENTS.md`、`documentation/API_CONTRACT.md`、`documentation/STAGE2_BASELINE_REPORT.md`、`documentation/STAGE3_REPORT.md` 与实际源码审计（函数与行号见下文）。
> 前置条件：Stage 3 核心已实现并实测；粒子演出需与 Mode 控制互斥协调。

## 1. 目标与非目标

### 目标

- 从**真实建筑表面与幕墙**采样建立粒子目标位置、法线、类别与稳定 ID；不使用随机圆柱或抽象体替代建筑。
- 解构时建筑逐步转化为粒子，粒子可扩散、漂移、旋转；重组时返回各自目标并恢复完整建筑。
- 明确状态机（完整 / 解构中 / 粒子态 / 重组中），支持重复触发、中断与安全完成，无重入、跳变和资源泄漏。
- 保持相机可交互；粒子与建筑共享世界坐标；参数（速度、范围、密度、种子）可配置。

### 非目标

- 不修改冻结基线（git 标签 `stage2-baseline`）或已验收 Generator。
- 不修改 Stage 2 / Stage 3 入口；Stage 4 使用独立入口。
- 不引入新第三方依赖；不提前承诺粒子数量或帧率。
- 不在本阶段实现 Night / Geometry 模式（Stage 5）。

## 2. 只读审计结论（函数与行号）

### 2.1 可复用的采样接口

| 接口 | 位置 | 实际返回 | 关键约束 |
|---|---|---|---|
| `sampleSurface(count, seed)` | `src/burj-generator-stage2-final.js:1971-2006` | `{positions: Float32Array(3n), normals: Float32Array(3n)（面法线）, surfaceIds: Uint8Array(n), count}` | 按三角形面积加权、确定性；`surfaceIds` 0=tower / 1=spire / 2=podium；首次 `n>0` 调用构建约 40 MB 面积表（`_getSurfaceCache`，`:1881-1935`），缓存至 `dispose()`；未生成时抛错 |
| `sampleFacade(count, options)` | `:1687-1762` | `{count, positions, normals, floors, styles}` 或 `null` | 面积加权、确定性；采样源仅 `glass / podiumGlass / louvres`（`:1643-1655`）；`options = {styles, offset=0.05, seed}`；缓存按 styles 键存于 `_facadeSampleCache` |
| `getSurfaceGeometries()` | `:1937-1939` | `data.surfaces.slice()`，3 项 | 只读借用；generator 的 group 无变换，顶点即世界坐标 |
| `getFacadeMeshes()` | `:1771-1779` | `{glass?, podiumGlass?, louvres?, fins?, trim?}` 浅拷贝 | InstancedMesh 的 geometry / instanceMatrix / aFacade 归生成器所有，**只读引用，不得 dispose** |
| `setFacadeVisible(visible, part)` | `:1781-1782` | boolean | 整体作用于 Group，部件作用于单个 Mesh；整体 `true` 不恢复被单独关闭的部件 |
| `dispose()` | `:1842-1876` | — | 清空 `_surfaceCache` / `_facadeSampleCache` / `_facadeSource` 等；粒子模块必须在 generator.dispose() 之前释放自己 |

### 2.2 数据结构与坐标

- `aFacade(vec4)`（`API_CONTRACT §4.5`）：`x=floor`（塔冠 −1、裙楼 −2）、`y=tier 内周向 0–1`、`z=y0/828`、`w=FACADE_STYLE`（0=TOWER_GLASS,1=PODIUM_GLASS,2=MECH_LOUVRE,3=CROWN_LOUVRE）。
- `sampleFacade` 返回的 `floors` / `styles` 直接来自 `aFacade.x/.w`，可作为粒子类别与颜色映射依据。
- Stage 3 的 `matrix-effect.js:offsetGeometry()` 已验证“沿法线外移副本”的做法；粒子目标可复用同一类空间映射思路，但必须重新采样，不复用 Matrix 的叠加几何。

### 2.3 资源与生命周期边界

- 生成器材质共享：`glass` 与 `podiumGlass` 共用 `facadeGlass`，`fins` 与 `trim` 共用 `facadeMetal`（`API_CONTRACT §4.5`）。**不得修改或 dispose 这些共享材质**。
- 建筑逐步渐隐需要临时材质：由粒子模块克隆材质并设置 `transparent/opacity`，原材质引用保存；结束时原样设回，克隆材质由模块 dispose。
- App 主循环 `src/main-stage3.js:695-723`：`controls.update() → _constrainCamera() → matrix.update() → render`；Stage 4 插入 `particle.update(dt)`，顺序在 matrix 之后、render 之前。
- App `dispose()` `:728-...`：先释放自有模块（matrix / particle），再 generator.dispose()；顺序不可颠倒。
- 相机防穿模 `_buildCameraClearance()` / `_pushCameraOutOfBuilding()`（`:~540-590`）不依赖建筑可见性，粒子态下继续生效。

## 3. 技术方案（选定）

### 3.1 总体结构

新增独立模块 `src/particle-system.js`，创建：

- 一个 `THREE.Points`（单一 draw call），包含目标位置、法线、散布偏移、延迟、类别、稳定 ID 等 BufferAttribute；
- 一个自有 `ShaderMaterial`，用 `uProgress`（0=完整，1=粒子态）在 GPU 上插值目标位置 → 散布位置，不逐帧上传位置数组；
- 一套克隆材质用于建筑渐隐（模块自有，结束时恢复原材质）。

### 3.2 粒子目标生成

- 调用 `generator.sampleSurface(nSurface, seed)` 得到主体/尖塔/裙楼表面点；调用 `generator.sampleFacade(nFacade, {seed, styles:[0,1,2]})` 得到玻璃/百叶面板点。
- 合并为一份目标数组：`aTarget(vec3)`、`aNormal(vec3)`、`aCategory(float)`、`aStableId(float)`、`aScatter(vec3)`、`aDelay(float)`。
- **稳定 ID**：采样是确定性的（同一 seed、同一序号产生同一位置），因此 ID 定义为 `(源编号, 采样序号, seed)` 的确定性编码；重组时按同一 ID 回到同一目标，不重新采样。
- **散布目标** `aScatter`：由 hash(stableId, seed) 生成方向 + 半径，限制在可配置 `spread` 内；加入轻微切向漂移与旋转分量。
- **类别**：`surfaceIds`（0/1/2）与 `styles`（0–3）合并为 category，供颜色映射与分组延迟使用。
- 不调用 `sampleSurface` 高频重建；只在初始化时采样一次，结果缓存到模块，重复演出复用。

### 3.3 状态机

| 状态 | `uProgress` | 行为 |
|---|---|---|
| `INTACT` | 0 | 粒子不可见，建筑完整可见 |
| `DISINTEGRATING` | 0→1 | 建筑克隆材质 opacity 递减；粒子 opacity 递增并向散布位置移动 |
| `PARTICLES` | 1 | 建筑隐藏；粒子漂移/旋转 |
| `REASSEMBLING` | 1→0 | 粒子返回目标；建筑 opacity 递增恢复 |

- 用**单一连续 `uProgress`** 驱动，不直接跳变；触发中断时从当前值反向，不重新初始化。
- 提供 `disintegrate()` / `reassemble()` / `toggle()` / `cancel()`；重复触发安全（相同状态直接返回）。
- 演出期间锁定 Matrix 模式切换（避免两个系统争抢可见性/材质）；结束或取消后解锁。

### 3.4 渲染与性能

- `THREE.Points` + `gl_PointSize`（受距离与 DPR 限制）；`depthWrite:false`、`depthTest:true`，可选 Additive 或 Normal blending。
- 粒子数量**不在本计划承诺具体值**；实现后按质量档位实测确定（建议先做低/中/高三档，例如 2 万 / 6 万 / 15 万，仅为测试起点而非验收指标）。
- 控制 overdraw：点尺寸上限、透明排序、避免全屏覆盖；DPR 沿用 App 的 `maxPixelRatio` 限制。
- `sampleSurface` 首次约 40 MB 缓存由生成器持有，`dispose()` 释放；粒子模块自身只持有 typed arrays 与克隆材质。

### 3.5 模式接入

- 新增 `index-stage4.html`（复制 Stage 2/3 入口结构）与 `src/main-stage4.js`（复制 Stage 3 主程序，增加粒子模块接入）。
- 按键 `P` 触发解构/重组；HUD MODE 显示 `STAGE 4 · PARTICLES / INTACT`。
- `App.init()` 中创建粒子模块但不启动；`_frame()` 中 `particle.update(dt)`；`dispose()` 中先 `particle.dispose()`。
- Stage 2 / Stage 3 入口保持不变，作为回归基线。

## 4. 文件变更清单（全部为新增，除计划文档外无既有源码改动）

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/particle-system.js` | 新增 | 采样、目标数组、状态机、GPU Points、克隆材质与生命周期 |
| `index-stage4.html` | 新增 | Stage 4 入口 |
| `src/main-stage4.js` | 新增 | Stage 3 主程序 + 粒子接入 |
| `documentation/STAGE4_INTEGRATION_PLAN.md` | 新增 | 本计划 |
| `documentation/API_CONTRACT.md` | 小幅修正 | 已修正 `§4.7` 中“Stage 2 有缺陷”的过时表述（本次审计顺带完成） |
| `src/burj-generator-stage2-final.js` | **不改** | 冻结生成器 |
| `index-stage2-test.html` / `index-stage3.html` | **不改** | 回归入口 |

## 5. 资源所有权

| 资源 | 所有者 | 释放时机 |
|---|---|---|
| 粒子目标 typed arrays（aTarget/aNormal/aScatter/...） | 粒子模块 | `particle.dispose()` |
| Points 几何与 ShaderMaterial | 粒子模块 | `particle.dispose()` |
| 克隆的建筑材质 | 粒子模块 | 演出结束恢复原材质；`particle.dispose()` 释放克隆 |
| 原建筑材质 / geometry / instanceMatrix / aFacade | Generator | 只读借用，**不得修改或 dispose** |
| `sampleSurface` 面积表 / `sampleFacade` 缓存 | Generator | 由 `generator.dispose()` 释放；粒子模块不触碰 |

`dispose()` 幂等；多次演出不重建采样数据；不得使 Stage 2/3 资源数量减少。

## 6. 回退方法

1. 不加载 `index-stage4.html` 即回到 Stage 3 / Stage 2 状态（入口与生成器均未改动）。
2. 撤销 Stage 4 提交：`git revert <stage4-commit>`；不改写历史、不触碰 `stage2-baseline` 标签。

## 7. 测试计划（实现后逐项执行并记录 PASS / FAIL / NOT_RUN）

| 类别 | 检查 |
|---|---|
| 语法 | `node --check` 覆盖全部新增 JS；HTML importmap 指向 Three 0.160.0 |
| 浏览器启动 | `index-stage4.html` / `index-stage3.html` / `index-stage2-test.html` 均能加载，无未处理异常 |
| Shader | 控制台无 `THREE.WebGLProgram` 错误；无纹理/资源加载失败 |
| 目标贴合 | 粒子目标位置与 `sampleSurface` / `sampleFacade` 返回值逐点一致；无随机圆柱替代物 |
| 稳定 ID | 同一 seed 重复解构/重组后，粒子回到相同目标；位置误差为 0 |
| 状态机 | 完整→解构中→粒子态→重组中→完整；中途取消/重复触发无跳变、无重入 |
| 模式协调 | 演出期间 Matrix 切换被锁定；结束后 Day / Matrix 外观与 Stage 2/3 一致（逐像素比对） |
| 生命周期 | 连续 10 次演出与 `dispose()` 后资源数量稳定；generator 资源不减少 |
| 性能 | 同设备同视角记录 FPS / draw calls / triangles / 内存；与 Stage 3 对比并说明差异；不承诺具体帧率 |
| 截图留档 | 完整、粒子态、重组中至少一个视角截图；如环境无法截图，标记 NOT_RUN 并改用像素采样验证 |

## 8. 授权状态

- 用户于 2026-11-28 批准“开始”Stage 4 规划。
- 本文是**计划**，不是实现授权记录；未获明确批准前，不创建上述实现文件，不修改任何入口或 Generator。
