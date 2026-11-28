# Stage 4 接入计划：粒子解构与重组（PROPOSED — 第二轮深化）

> 状态：**PROPOSED，等待人工批准**。本文只包含只读审计结论、深化设计与测试计划；**尚未写入任何 Stage 4 实现代码**。
> 编写日期：2026-11-28（第一轮）/ 2026-11-28（第二轮深化）
> 原始版本：**保留在 Git 历史**，提交 `c4e6f4c`，可用 `git show c4e6f4c:documentation/STAGE4_INTEGRATION_PLAN.md` 取回。
> 依据：`AGENTS.md`、`documentation/API_CONTRACT.md`、`documentation/STAGE2_BASELINE_REPORT.md`、`documentation/STAGE3_REPORT.md` 与实际源码审计。

## 0. 第二轮修订摘要

外部审查认可第一轮架构，要求深化以下八项，均已纳入本文，**未推倒重写核心原则**：

| # | 审查要求 | 本文位置 | 修订要点 |
|---|---|---|---|
| 1 | 真实空间解构 | §3.4 | 用高度 + 世界坐标 + 程序化噪声的 Dissolve Shader 替代整体 opacity；对比两者对普通 Mesh / InstancedMesh / 共享材质 / 阴影的影响 |
| 2 | 粒子运动 | §3.5 | 法线脱离、加减速、噪声流场、旋转、漂移、稳定重组；单一 `uProgress` 连续函数保证中断/反向无跳变 |
| 3 | 采样完整性 | §2.1 / §3.2 / §2.4 | 修正 `FACADE_STYLE 3` 遗漏；补 fins / trim / entrances 覆盖策略；主体与幕墙重复采样去重；百叶近似说明；密度分配；坐标转换；缓存修复证据 |
| 4 | Matrix 融合 | §3.8 | Day / Matrix 双流程；解构前保存模式，Matrix 叠加层同步退出或注入相同 dissolve；材质/可见性/动画状态保存恢复表 |
| 5 | GPU 渲染边界 | §4 | frustumCulling / boundingSphere、position 属性与绘制数量、gl_PointSize 限制、overdraw、色调映射/颜色空间/雾、阴影、Shader 兼容性 |
| 6 | 状态机与生命周期 | §5 | 五种操作在各状态下的行为矩阵；重复触发、反向、后台恢复、时间步长过大、初始化失败、WebGL 上下文丢失 |
| 7 | 性能与初始化 | §6 | 延迟/分片采样、预热、质量档位、耗时与资源记录方法 |
| 8 | 分阶段实现 | §7 | 4A / 4B / 4C 各自文件、API、范围、测试、人工验收与回滚 |

同时修正第一轮测试计划中不合理的“误差为 0”和“无条件逐像素一致”要求，见 §11。

**保留的核心原则**：独立 `particle-system.js`；独立 Stage 4 入口；不修改冻结基线及已验收 Generator；真实建筑表面采样；确定性稳定 ID；GPU Shader 驱动；不逐帧上传位置；完整状态机与资源所有权管理。

## 1. 目标与非目标

### 目标

- 从**真实建筑表面与幕墙**采样建立粒子目标位置、法线、类别与稳定 ID；不使用随机圆柱或抽象体替代建筑。
- 解构时建筑按空间区域逐步溶解，粒子同步释放；重组时返回各自目标并恢复完整建筑。
- 明确状态机，支持重复触发、中断与安全完成，无重入、跳变和资源泄漏。
- 保持相机可交互；粒子与建筑共享世界坐标；参数可配置。

### 非目标

- 不修改冻结基线（git 标签 `stage2-baseline`）或已验收 Generator。
- 不修改 Stage 2 / Stage 3 入口；Stage 4 使用独立入口。
- 不引入新第三方依赖；不提前承诺粒子数量或帧率。
- 不在本阶段实现 Night / Geometry 模式（Stage 5）。

## 2. 只读审计结论（第二轮扩充）

### 2.1 采样接口的真实范围

| 接口 | 位置 | 真实范围 | 关键约束 |
|---|---|---|---|
| `sampleSurface(count, seed)` | `burj-generator-stage2-final.js:1971-2006` | `data.surfaces` 的**全部三角形**：tower / spire / podium，约 751k 三角形（面积表 `_getSurfaceCache` `:1881-1935`） | 面积加权、确定性；`surfaceIds` 0=tower / 1=spire / 2=podium；首次构建约 40 MB 缓存，至 `dispose()`；未生成时抛错 |
| `sampleFacade(count, options)` | `:1687-1762` | `_facadeSource` **仅 glass / podiumGlass / louvres**（`:1643-1655`），不含 fins / trim / entrances | 面积加权、确定性；`options = {styles, offset=0.05, seed}`；`styles` 按 `aFacade.w` 过滤；缓存按 styles 键存于 `_facadeSampleCache` |
| `getSurfaceGeometries()` | `:1937-1939` | `data.surfaces.slice()`，3 项 | 只读借用；group 无变换，顶点即世界坐标 |
| `getFacadeMeshes()` | `:1771-1779` | `{glass?, podiumGlass?, louvres?, fins?, trim?}` 浅拷贝 | geometry / instanceMatrix / aFacade 归生成器，**只读引用，不得 dispose** |
| `entrances` | `:653, :1110-1153` | `group.getObjectByName('entrances')`，含 3 个 BoxGeometry 雨棚 + 6 个 CylinderGeometry 立柱，普通 Mesh | 不在 surfaces / facade meshes 中，**无现成采样接口** |
| `setFacadeVisible(visible, part)` | `:1781-1782` | boolean | 整体作用于 Group，部件作用于单个 Mesh；整体 `true` 不恢复被单独关闭的部件 |
| `dispose()` | `:1842-1876` | — | 清空 `_surfaceCache` / `_facadeSampleCache` / `_facadeSource`；粒子模块必须先于生成器释放 |

**`FACADE_STYLE` 常量**（`:34`）：`TOWER_GLASS=0`、`PODIUM_GLASS=1`、`MECH_LOUVRE=2`、`CROWN_LOUVRE=3`。
- 第一轮计划写的 `styles:[0,1,2]` **会漏掉 `CROWN_LOUVRE=3`**。该样式确实存在：塔冠百叶在 `:1555` 以 `FACADE_STYLE.CROWN_LOUVRE` 写入 louvres 缓冲。
- 修正：采样时**不传 `styles`**（默认 `null`，采样全部），或显式传 `[0,1,2,3]`。

**fins / trim 覆盖**：
- `fins` 是 InstancedMesh，具备 `instanceMatrix` 与逐实例 `aFacade`（与 glass/louvres 同构），但 `sampleFacade` 不覆盖它。粒子模块需在自身内部实现等价采样（只读引用 `getFacadeMeshes().fins` 的 `instanceMatrix.array` 与 `aFacade.array`，复刻 `:1696-1760` 的面积加权逻辑），**不修改 Generator**。
- `trim` 是普通 Mesh（MeshAccumulator 几何，含 position/normal/uv/color/aFloor，带 groups），无实例。可在模块内按三角形面积采样其 geometry（复用 `sampleSurface` 思路，不调用它，因为 trim 不在 `data.surfaces` 中）。
- `entrances` 是普通 Mesh 组，无 aFacade；需遍历子 Mesh，按三角形面积采样，并以 mesh.matrixWorld 变换到世界坐标（调用前 `updateMatrixWorld(true)`）。

**主体与幕墙重复采样**：
- `sampleSurface` 的 tower 墙面包含被幕墙覆盖的玻璃墙区域；`sampleFacade` 的玻璃面板位于墙外约 `glassOffset=0.1 m` 加上结构偏移，两者空间上高度重叠。
- 策略：按**三维空间网格**（例如 2 m 立方）+ **法线相似性**（dot > 0.8）+ **构件类别**建立去重键，**不只用高度和周向角**；Y 形建筑的径向位置与三翼朝向都参与判定。同一键内若同时有墙面点与幕墙点，优先保留幕墙点，墙面点降级为备用（不删除，用于幕墙隐藏时的 Day 解构）。两类以 `category` 区分，避免把不同构件误判为重复。
- 去重只是采样阶段的空间分箱，不改变任何几何或材质。

**百叶近似采样**：
- `sampleFacade` 对 louvres 使用 `instanceMatrix` 的 X/Y 基向量生成面板平面内点（`:1745-1751`），并把点沿法线偏移 `offset`。这对玻璃面板是精确近似，但对百叶（单位几何为 28 顶点 / 14 三角形的叶片组）只是**面板平面近似**，不贴合真实叶片。
- 计划中如实标注为近似，不宣称精确；4C 阶段可选用 fins/louvres 的实例几何顶点采样作为补充（只读引用 geometry.attributes.position）。

**密度分配**：
- 基础按各类面积加权；但为避免幕墙玻璃淹没主体，设置分类上限比例（可调起点：tower 50%、spire 8%、podium 7%、幕墙玻璃 20%、百叶 7%、fins 5%、trim+entrances 3%），实际按面积与上限取较小值。
- **最低配额**：尖塔、塔冠（tower 高处区间）、trim 与 entrances 等小面积/细节构件必须保留最低采样数（例如每类不少于总量的 1%，具体值在 §6 实测后定），防止面积加权导致这些区域几乎没有粒子。
- 每类稳定 ID 独立编码，重组时按 ID 回到各自目标。

**世界坐标与局部坐标**：
- `generator.group.position = (0,0,0)`、无旋转缩放，`getSurfaceGeometries()` 的顶点即世界坐标。
- InstancedMesh：`worldMatrix = mesh.matrixWorld * instanceMatrix`；`worldPos = worldMatrix * vec4(localPos, 1)`。法线必须用 `new THREE.Matrix3().getNormalMatrix(worldMatrix)` 变换后归一化（`getNormalMatrix` 内部为逆转置），**不假设实例为均匀缩放**。采样前调用 `mesh.updateMatrixWorld(true)`。
- 普通 Mesh（trim / entrances）：`worldMatrix = mesh.matrixWorld`；`worldPos = worldMatrix * vec4(localPos, 1)`，法线同样用 `getNormalMatrix(worldMatrix)` 变换；采样前调用 `updateMatrixWorld(true)`。

### 2.2 数据结构

- `aFacade(vec4)`：`x=floor`（塔冠 −1、裙楼 −2）、`y=tier 内周向 0–1`、`z=y0/828`、`w=FACADE_STYLE`。
- `sampleFacade` 返回的 `floors` / `styles` 直接来自 `aFacade.x/.w`，作为类别与颜色映射依据。
- `sampleSurface` 返回面法线（非顶点插值法线），适合作为粒子脱离方向。

### 2.3 资源与生命周期边界

- 材质共享：`glass` / `podiumGlass` 共用 `facadeGlass`，`fins` / `trim` 共用 `facadeMetal`（API_CONTRACT §4.5）。**不得修改或 dispose 共享材质**；溶解用模块自有克隆材质。
- App 主循环 `main-stage3.js:695-723`：`controls.update() → _constrainCamera() → matrix.update() → render`；Stage 4 插入 `particle.update(dt)` 于 matrix 之后、render 之前。
- App `dispose()` `:728-...`：先释放自有模块（matrix / particle），再 `generator.dispose()`；顺序不可颠倒。
- 相机防穿模（`_buildCameraClearance` / `_pushCameraOutOfBuilding`）不依赖建筑可见性，粒子态继续生效。

### 2.4 `sampleSurface` 缓存缺陷已修复的实际证据

| 证据类型 | 内容 |
|---|---|
| 缺陷根因 | `_buildTower()` 把截面环数组写入 `_surfaceCache`，覆盖 `sampleSurface` 的三角形面积表；`_getSurfaceCache()` 直接返回环数组，解构得到 undefined，访问 `tri[0]` 抛 TypeError |
| 修复提交 | `ebdacc9`（`fix: repair sampleSurface cache collision and restore Stage 1 compat APIs`），diff 中明确把环缓存重命名为 `_ringCache`，并在 `dispose()` 清空两个缓存 |
| 运行时实测（记录在 `API_CONTRACT.md §2.9`、`STAGE2_BASELINE_REPORT.md §4.3`） | `sampleSurface(0).count === 0`；`sampleSurface(10)` 返回 `count === 10`、positions 全部有限、`surfaceIds ∈ {0,1,2}`、同 seed 两次调用结果一致；未生成时抛“请先调用 generate()”；`dispose()` 后同样抛错 |
| 可复现命令 | 浏览器控制台：`const g = __burjApp.generator; const s = g.sampleSurface(10); [s.count, Array.from(s.surfaceIds), Number.isFinite(s.positions[0])]` |

结论：Stage 4 可以安全依赖 `sampleSurface`，但首次调用仍有约 40 MB 成本，必须延迟初始化（§6）。

## 3. 技术方案（第二轮深化）

### 3.1 总体结构

新增独立模块 `src/particle-system.js`，创建：

- 一个 `THREE.Points`（单一 draw call），含 `aTarget / aNormal / aScatter / aDelay / aRelease / aCategory / aStableId / aSpin` 等属性；
- 一个自有 `ShaderMaterial`，用 `uProgress`（0=完整，1=粒子态）与 `uTime` 在 GPU 上插值，**不逐帧上传位置数组**；
- 一套克隆材质（模块自有）用于建筑空间溶解，原材质引用保存，结束时原样设回。

### 3.2 粒子目标生成（补充完整性）

- 按 §2.1 的六类源分别采样，合并为一份目标数组；类别编码：`0=tower,1=spire,2=podium,3=glass,4=podiumGlass,5=louvre,6=fin,7=trim,8=entrance`。
- 稳定 ID：`(源编号, 采样序号, seed)` 的确定性编码；由确定性采样保证同一 ID 永远对应同一目标，重组按 ID 返回。
- `aRelease`：**唯一的空间溶解/释放阈值**，由目标的世界高度与程序化噪声计算（见 §3.4）。建筑片元 discard 与粒子出现都只比较 `aRelease` 与统一进度，保证“局部消失 ↔ 粒子释放”严格同步。
- `aScatter` / `aSpin` / `aDelay`：由 hash(stableId, seed) 生成，限制在可配置 `spread` 内。**`aDelay` 只用于粒子运动的时间错位（旋转/流场相位/运动延迟），不得参与释放判定、不得改变建筑与粒子的同步关系**；释放完全由 `aRelease` 决定。
- 采样只做一次，缓存到模块；重复演出复用同一目标数组。

### 3.3 稳定 ID 与确定性

- 不使用随机数生成器在演出期间产生新值；所有随机性预烘焙为 attribute。
- `uSeed` 变化时只在显式 `rebuild()` 时重新采样，普通 `toggle()` 不改变 ID 与目标。

### 3.4 真实空间解构（Dissolve Shader）

**方案对比**：

| 维度 | 整体 opacity 渐变（不采用为最终方案） | 空间 Dissolve（采用） |
|---|---|---|
| 视觉 | 整栋楼均匀变透明，无局部消失感，像淡出而非解构 | 由高度 + 3D 噪声形成移动溶解边界，建筑局部消失，粒子从边界同步释放 |
| 材质 | 需把所有材质设为 transparent，破坏 depthWrite 与排序；共享材质需克隆 | 保持 opaque 与 depthWrite，用 `discard` 剔除片元；仍需克隆材质注入，但不引入透明排序 |
| 普通 Mesh | 直接克隆即可 | 通过 `onBeforeCompile` 注入 `vWorldPosition` 与 dissolve 阈值 |
| InstancedMesh | 克隆材质后整体透明，实例间无法区分 | 注入代码需处理 `#ifdef USE_INSTANCING`，用 `instanceMatrix` 计算世界坐标；Three 的 `worldpos_vertex` chunk 已处理，可复用 |
| 共享材质 | 必须逐个克隆，且 glass/podiumGlass、fins/trim 共享关系易被破坏 | 同样逐个克隆，但只注入 uniform 与 discard，不修改原材质属性；恢复时设回引用即可 |
| 阴影 | 半透明仍投射完整阴影，视觉矛盾；需额外处理 | 溶解区域应同步失去阴影；初期关闭 `sunLight.castShadow`，4C 可用自定义 `customDepthMaterial` 注入相同 discard |
| 与粒子同步 | 无空间对应关系，粒子来源与消失区域无关 | 同一 `aRelease` 阈值函数同时驱动建筑 discard 与粒子出现，严格同步 |

**实现要点**：
- 克隆每个建筑 Mesh 的材质，使用 `onBeforeCompile` 注入：
  - vertex：计算 `vWorldPosition`（含 instancing 分支）；
  - fragment：`float threshold = aReleaseLike(vWorldPosition.y, noise3D(vWorldPosition*scale)); if (uDissolve > threshold) discard;`
- `uDissolve` 与粒子 `uProgress` 由同一状态机进度驱动（可带少量偏移形成“先溶解后释放”的层次）。
- 溶解边界可加窄发光边（噪声边缘发绿/白），但强度受限，避免变成全楼发光。
- 阴影：解构期间关闭日光阴影（记录原 `castShadow` 并在恢复时设回 + `shadowMap.needsUpdate = true`）；不承诺溶解阴影的精确同步，4C 可作为增强。

### 3.5 粒子运动（非线性 GPU）

全部在 vertex shader 中以 `uProgress` / `uTime` 计算，位置是进度的连续函数：

1. **法线脱离**：`detach = aNormal * uDetach * easeOut(p)`，粒子先从表面沿法线“弹出”。
2. **加速/减速**：`p = clamp((uProgress - aDelay) / (1 - aDelay), 0, 1)`，`ease = p*p*(3-2p)`（smoothstep），保证起点/终点速度为零，无跳变。
3. **散布**：`scatter = aScatter * uSpread * ease`，方向由稳定 ID hash 预烘焙。
4. **噪声流场**：`float activity = smoothstep(0.0, 0.15, p); flow = curlNoise(aTarget*0.008 + uTime*0.15) * uDrift * activity`。`activity` 在完全粒子态（p=1）保持 1，使粒子持续漂浮；在 p=0 归零。
5. **旋转**：`rotAngle = aSpin + uTime*uSpinSpeed`，用于旋转 point sprite 内的 `gl_PointCoord`（UV 旋转），不旋转世界位置，避免影响目标回归。
6. **漂移**：`sin` 组合的低频摆动，幅度同样乘 `activity`，粒子态持续、完整态归零。
7. **稳定重组**：`p=0` 时 `pos = aTarget` 严格成立（公式保证）；`activity=0` 时 flow / drift 全部归零，不会残留偏移。容差见 §11。
8. **完全粒子态**：p=1 时位置 = `aTarget + aScatter*uSpread + flow(uTime) + drift(uTime)`，随 uTime 持续变化、不会冻结；重组时 `activity` 平滑降到 0，粒子回到各自目标。

**中断/反向无跳变**：因为 `pos` 是 `uProgress` 的纯函数，`cancel()` / 中途反向只改变 `uProgress` 的变化方向，不重置 `uTime`、不重采样、不重建属性；允许从任意进度平滑回落。

### 3.6 状态机（深化见 §5）

单一连续 `uProgress ∈ [0,1]` 驱动全部视觉；状态是进度的语义标签，不是额外的位置状态。

### 3.7 渲染与性能边界（详见 §4）

### 3.8 Matrix 模式融合

**日间（Day）流程**：
1. 触发解构 → 保存当前 Day 状态（曝光/天空/背景/环境反射/阴影/幕墙可见性）；
2. 关闭阴影 → 建筑空间溶解 → 粒子同步释放；
3. 重组结束 → 恢复全部保存状态 → `shadowMap.needsUpdate = true`。

**Matrix 流程（两种策略）**：
- **4C 最终目标**：Matrix 模式下**直接解构与重组**——给 Matrix 叠加 Shader 注入与建筑相同的 `aRelease` / `uDissolve` 逻辑，字符随建筑局部消失、粒子从同一边界释放，重组后 Matrix 原样恢复。必须验证 Matrix 的外移几何（外移 0.25 m）与建筑溶解边界对齐。
- **临时回退（仅限 4A/4B 验证阶段，或 4C 对齐失败时）**：解构前退出 Matrix 恢复 Day，再执行标准解构，结束后恢复 Matrix。这是兜底方案，**不是最终目标**。

**状态保存与恢复表**：

| 状态项 | 保存时机 | 恢复时机 |
|---|---|---|
| `matrixMode` / `matrix.active` | 解构触发前 | 重组完成或 cancel 后 |
| `renderer.toneMappingExposure` | 同上 | 同上 |
| `scene.background` / `scene.environment` / `sky.visible` | 同上 | 同上 |
| `sunLight.castShadow` | 同上 | 同上 + `needsUpdate` |
| `facadeGroup.visible` 与各部件 `visible` | 同上 | 同上（只恢复整体 group，不改部件，遵循 `setFacadeVisible` 语义） |
| 建筑材质引用（原材质数组） | 克隆前 | 结束时逐 Mesh 设回，克隆材质 dispose |
| `uProgress` / 状态枚举 | 全程 | cancel 时从当前值反向，不重置 |

**互斥**：演出期间锁定 Mode 切换（`M` 键忽略或排队），避免两个系统争抢材质/可见性；结束或 cancel 后解锁。

## 4. GPU 渲染边界

| 项 | 设计与理由 |
|---|---|
| boundingSphere / frustumCulling | 粒子在 GPU 上位移会超出原始包围球；设置 `points.frustumCulled = false`（可靠且简单），或按 `uSpread` 上限手动扩大 `geometry.boundingSphere`。优先前者 |
| BufferGeometry position | `THREE.Points` 必须有 `position` 属性；用 `aTarget` 作为 position（顶点数 = 粒子数），绘制数量 `geometry.setDrawRange(0, particleCount)`；实际位置由 shader 覆盖 |
| gl_PointSize | 硬件 `ALIASED_POINT_SIZE_RANGE` 上限（常见 255 或 1024）；`gl_PointSize = clamp(size * (300.0 / -mvPosition.z), 1.0, maxSize)`，`maxSize` 由 `gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)` 在初始化时读取并 clamp |
| 透明 overdraw | `depthWrite:false`、`depthTest:true`；点尺寸上限 + 粒子数分档；避免全屏密集覆盖；Additive 与 Normal blending 可切换（Additive 在暗背景更亮，Normal 更易控 overdraw） |
| 色调映射 / 颜色空间 / 雾 | 自定义 ShaderMaterial 默认不参与 tonemapping；粒子颜色需包含 `#include <colorspace_fragment>` 以正确输出 sRGB；雾可选 `#include <fog_pars_fragment>` / `#include <fog_fragment>`，粒子态环境近黑时可忽略。记录实际选择 |
| 阴影 | 解构期间关闭 `sunLight.castShadow`（保存/恢复），不渲染溶解阴影；4C 可用 `customDepthMaterial` 注入同一 discard 实现精确阴影 |
| 普通 Mesh / InstancedMesh Shader 兼容 | 溶解注入用 `onBeforeCompile`：vertex 中 `#ifdef USE_INSTANCING` 时从 `instanceMatrix` 计算世界坐标；fragment 用 varying `vWorldPosition`。Three 的 `worldpos_vertex` chunk 已包含 instancing 处理，可复用；Matrix 的自定义 ShaderMaterial 不参与此注入（见 §3.8） |

## 5. 状态机与生命周期

### 5.1 状态与操作矩阵

状态：`INTACT`、`DISINTEGRATING`、`PARTICLES`、`REASSEMBLING`。

| 操作 | INTACT | DISINTEGRATING | PARTICLES | REASSEMBLING |
|---|---|---|---|---|
| `disintegrate()` | 启动 0→1，进入 DISINTEGRATING | 无操作（已在推进） | 无操作 | **反向**：目标改为 **1**，进入 **DISINTEGRATING**（从当前进度平滑上行） |
| `reassemble()` | 无操作 | **反向**：目标改为 0，进入 REASSEMBLING | 启动 1→0，进入 REASSEMBLING | 无操作 |
| `toggle()` | 等同 disintegrate | 等同 reassemble | 等同 reassemble | 等同 disintegrate |
| `cancel()` | 无操作 | 反向到 INTACT | 反向到 INTACT | 保持反向到 INTACT（不重定向） |
| `dispose()` | 释放全部资源 | 先安全回 INTACT 视觉再释放 | 同左 | 同左；幂等 |

### 5.2 异常与边界

| 场景 | 处理 |
|---|---|
| 重复触发 | 相同目标状态直接返回；不重建资源、不重启进度 |
| 中途反向 | 仅改变 `uProgress` 的目标值与方向；不重置 `uTime`、不重采样；位置连续 |
| 后台页面恢复 | `update(dt)` 对 dt 做 clamp（建议 ≤ 0.05 s）；`visibilitychange` 时暂停推进，恢复后继续 |
| 时间步长过大 | clamp 到上限；禁止一帧跨越整个进度区间造成跳变 |
| 初始化失败 | try/catch 包住采样与材质克隆；失败则回退到 INTACT 原始视觉，释放已创建的临时资源，不破坏建筑与 Stage 3 |
| WebGL 上下文丢失 | 监听 `webglcontextlost`：暂停 update、`setAnimationLoop(null)`、显示错误；`webglcontextrestored` 时重建 program/材质后回到 INTACT（若环境支持），否则保持错误提示 |
| 资源释放顺序 | `particle.dispose()` → `matrix.dispose()` → `generator.dispose()`；模块只 dispose 自有克隆材质、几何与纹理 |

## 6. 性能与初始化

- **避免阻塞首帧**：不在 `App.init()` 中同步调用 `sampleSurface`（首次约 40 MB、约数百毫秒）。首帧完成后用 `setTimeout(0)` / `requestIdleCallback` 启动，并把六类采样拆成多帧分片；期间显示“PREPARING PARTICLES”提示。低档可在初始化时只采样部分类别。
- **资源预热**：分片结束后调用 `renderer.compile(scene, camera)` 预编译粒子与溶解材质，记录编译耗时，避免首次演出卡顿。
- **质量档位**（起点，非验收指标）：低 / 中 / 高分别以粒子数、点尺寸上限、噪声八度数为维度；实际值由 §11 实测后确定并写入报告，不提前承诺帧率。
- **记录项**：采样耗时、`renderer.compile` 耗时、每粒子字节数按实际 typed array 统计（目标/法线/散布各 3×float32=12 B，spin/delay/release/category 各 4 B，**稳定 ID 用 Uint32Array 单分量 4 B，避免 Float32 24 位尾数在大 ID 上碰撞**，合计约 56 B/粒子）、GPU buffer 体积按各 `attribute.array.byteLength` 求和、克隆材质与 program 增量、Day/粒子态的 draw calls / triangles / FPS / 显存。
- **DPR**：沿用 App 的 `maxPixelRatio` 限制，粒子点尺寸按 DPR 校正。

## 7. 分阶段实现

### 7.1 Stage 4A — 粒子基础引擎

| 项 | 内容 |
|---|---|
| 新增文件 | `src/particle-system.js`（采样 + Points + 基础 Shader + 最小状态机）、`index-stage4.html`、`src/main-stage4.js`（最初仅接入粒子，不启用溶解） |
| 公共 API | `createParticleSystem({scene, generator, options})` → `{update(dt), disintegrate(), reassemble(), toggle(), cancel(), dispose(), getState(), setOptions()}` |
| 实现范围 | 完整采样（六类源 + 去重 + 稳定 ID）、GPU 位置插值、纯粒子显隐（建筑仍可见）、INTACT/PARTICLES 两态 |
| 测试标准 | 语法、浏览器启动、Shader 无错误、目标位置与采样值一致（容差 §11）、稳定 ID 可复现、资源不泄漏 |
| 人工验收 | 粒子 visibly 贴合建筑轮廓，非随机圆柱；可重复显隐 |
| 回滚 | 不加载 `index-stage4.html`；`git revert` 4A 提交 |

### 7.2 Stage 4B — 空间解构与重组

| 项 | 内容 |
|---|---|
| 新增文件 | 修改 `src/particle-system.js`（Dissolve Shader、克隆材质、完整状态机、阴影/模式协调）；可选 `src/dissolve-material.js`（若注入逻辑需要独立文件） |
| 公共 API | 增加 `getProgress()`、`setQuality(level)`；`disintegrate/reassemble/cancel` 完整语义 |
| 实现范围 | 高度 + 噪声 Dissolve；aRelease 同步；四态状态机；Day 流程；阴影保存/恢复 |
| 测试标准 | 溶解边界随进度移动；粒子从边界同步释放；中断/反向无跳变；Day 外观恢复（合理容差）；10 次循环无资源增长 |
| 人工验收 | 建筑局部消失与粒子释放看起来是同一过程；重组后建筑完整 |
| 回滚 | 保留 4A（粒子仍可用），只 revert 4B 的溶解部分 |

### 7.3 Stage 4C — Matrix 融合与视觉优化

| 项 | 内容 |
|---|---|
| 新增文件 | 修改 `src/particle-system.js` 与 `src/main-stage3.js` 的 Stage 4 副本（Matrix 注入或模式保存策略）；新增视觉参数与质量档位控制 |
| 公共 API | `setMatrixSync(enabled)`、`setVisualOptions()`（发光边、旋转、流场强度） |
| 实现范围 | Matrix 基础/增强策略、视觉优化、性能分档、耗时记录、上下文丢失处理 |
| 测试标准 | Matrix → 解构 → 重组 → Matrix 全流程无悬空字符/残留轮廓；性能数据记录完整 |
| 人工验收 | 两种模式下解构演出均自然；最终视觉由用户确认 |
| 回滚 | 保留 4A/4B，revert 4C；Matrix 融合退回基础策略 |

## 8. 文件变更清单（全部为新增，除计划文档外无既有源码改动）

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/particle-system.js` | 新增（4A）/ 扩充（4B/4C） | 采样、目标数组、状态机、GPU Points、溶解材质与生命周期 |
| `src/dissolve-material.js` | 可选新增（4B） | onBeforeCompile 溶解注入逻辑 |
| `index-stage4.html` | 新增（4A） | Stage 4 入口 |
| `src/main-stage4.js` | 新增（4A）/ 修改（4B/4C） | Stage 3 主程序 + 粒子/模式接入 |
| `documentation/STAGE4_INTEGRATION_PLAN.md` | 更新 | 本深化版本；原始版本在 git `c4e6f4c` |
| `src/burj-generator-stage2-final.js` | **不改** | 冻结生成器 |
| `index-stage2-test.html` / `index-stage3.html` | **不改** | 回归入口 |

## 9. 资源所有权

| 资源 | 所有者 | 释放时机 |
|---|---|---|
| 粒子目标 typed arrays | 粒子模块 | `particle.dispose()` |
| Points 几何与 ShaderMaterial | 粒子模块 | `particle.dispose()` |
| 克隆的建筑材质 / 溶解材质 | 粒子模块 | 演出结束恢复原材质；`particle.dispose()` 释放克隆 |
| 原建筑材质 / geometry / instanceMatrix / aFacade | Generator | 只读借用，**不得修改或 dispose** |
| `sampleSurface` 面积表 / `sampleFacade` 缓存 | Generator | 由 `generator.dispose()` 释放；粒子模块不触碰 |

`dispose()` 幂等；多次演出不重建采样数据；不得使 Stage 2/3 资源数量减少。

## 10. 回退

1. 不加载 `index-stage4.html` 即回到 Stage 3 / Stage 2 状态（入口与生成器均未改动）。
2. 分阶段回退：4C → 4B → 4A 逐段 `git revert`，保留已验收的前一子阶段。
3. 极端情况下比对冻结标签 `stage2-baseline`（`bfdb2d3`），但会丢失 Stage 2.1 热修复，需谨慎。

## 11. 测试计划（修正不合理要求）

| 类别 | 检查 | 通过标准 |
|---|---|---|
| 语法 | `node --check` 覆盖新增 JS | 无语法错误 |
| 浏览器启动 | Stage 4 / 3 / 2 入口均可加载 | 无未处理异常，Canvas 有效 |
| Shader | 控制台 | 无 `THREE.WebGLProgram` 错误，无资源加载失败 |
| 目标贴合 | 粒子 aTarget vs 采样值 | 位置误差 **≤ 1e-3 m**（浮点容差，非绝对 0） |
| 稳定 ID | 重复解构/重组 | 同一 ID 回到同一目标，位置误差 ≤ 1e-3 m；不要求绝对零 |
| 状态机 | 四态 + 重复触发 + 中途反向 + cancel | 无跳变（相邻帧位置变化连续）、无重入、无资源增长 |
| 采样完整性 | 六类源粒子均存在；`CROWN_LOUVRE=3` 有粒子 | 分类计数 > 0；fins/trim/entrances 非空 |
| 模式协调 | Day/Matrix 解构与重组 | 无悬空字符、无残留轮廓；恢复后视觉一致，**允许抗锯齿/时序导致的 ≤ 0.5% 像素差异且最大色差 ≤ 16**；不要求无条件逐像素一致 |
| 生命周期 | 10 次演出 + dispose | 资源数量稳定；generator 资源不减少；模块资源归零 |
| 性能 | 同设备同视角记录 FPS / draw calls / triangles / 内存 / 采样与编译耗时 | 与 Stage 3 对比并说明差异；**不承诺具体帧率或粒子数** |
| 截图留档 | 完整 / 粒子态 / 重组中截图 | 环境无法截图则标记 NOT_RUN，改用像素采样验证 |

## 12. 授权状态

- 用户已完成第一轮计划的外部审查，**总体认可架构但暂不批准实现**，要求第二轮深化。
- 用户于 2026-11-28 授权“仅修改计划文档，不编写实现代码”。
- 本文为深化后的 PROPOSED 计划。
- **2026-11-28 实现进度**：4A 粒子基础引擎已批准并实现；4B 空间解构与重组已批准、已实现并人工验收通过；4C Matrix 融合已批准、已实现并实测，等待人工视觉验收。
- 4A 报告：`documentation/STAGE4A_REPORT.md`；4B 报告：`documentation/STAGE4B_REPORT.md`。
