# 引擎可复用性审计（Stage 6，只读）

> 状态：**PROPOSED 设计输入**。本轮未修改任何源码、冻结基线或已验收入口。
> 日期：2026-11-29
> 依据：完整阅读 `AGENTS.md`、`documentation/` 全部计划/报告、`reports/` 测试报告，以及 `src/*.js` 全部源码（含 2026-11-29 重构后的当前版本）。
> 标记：**EXISTS（源码已有）** / **PROPOSED（建议，未实现）** / **NOT_IMPLEMENTED**。

## 1. 结论摘要

- 所有 Stage 3–5 效果模块都是**工厂函数 + 实例状态**，没有模块级可变单例；多建筑复用主要是“每栋建筑调用一次工厂 + 去掉硬编码常量/世界原点假设”，**不需要重写**。
- 三个真正的阻断项：
  1. **坐标空间**：Matrix 用世界 XZ `atan2`、溶解阈值用世界 Y（相对 0）、采样结果未施加 `matrixWorld` —— 建筑一旦离开原点就会错位。
  2. **单一 ShaderMaterial 的 `uDissolve`**：一个 `createMatrixEffect` 实例只有一个 uniform 对象，无法让多栋建筑独立溶解；建议每栋一个实例并共享图集。
  3. **稳定 ID 没有建筑命名空间**：`encodeStableId(category,index)`（`particle-utils.js:46`）两栋建筑的 `(TOWER,0)` 会碰撞。
- 现有 `BUILDING_GENERATORS`（`burj-generator-stage2-final.js:2084`）只是 `id → class` 映射，**不含实例、摆放、能力、质量档位**；需要在其外层增加 Adapter/Registry，而不是改动它。
- 冻结 Generator 本身（Y 形截面、163 层、退台、塔冠、尖塔、裙楼）应当**保持为哈利法塔专属实现**，通过 Adapter 接入；不要把它改造成通用生成器。

## 2. 模块通用性总表

| 模块 | 通用性 | 关键事实（EXISTS） | 需要改造（PROPOSED） |
|---|---|---|---|
| `matrix-atlas.js` | **高，可原样复用** | `createAtlas(options)` `:23`，只依赖 canvas；`GLYPH_CHARS='01'` `:12` 是设计选择；`seed` 参数实际未使用 | 允许注入到 `createMatrixEffect`，全城共享一张纹理，避免 N 份 512² Canvas |
| `particle-utils.js` | **高（纯函数）** | `allocateCounts/transitionFor/settleState` `:69/125/147` 与建筑无关；`Uint32` ID `:46` 避免 Float32 碰撞 | `CATEGORY` 名称 `:7` 是 Burj 专属；ID 增加 building 命名空间；`palette()` 改为数据驱动 |
| `visibility-controller.js` | **高** | `createVisibilityController(generator)` `:9`，两布尔取与 `:16`，无资源 | 每栋一个实例（或按 id 键控） |
| `dissolve-material.js` | **中高** | uniform 在工厂内部创建 `:92-93`，**天然每实例独立**；`onBeforeCompile` 支持 instancing `:115`；CPU/GLSL 噪声同源 | 阈值改为 `{baseY,height}`（现为世界 Y+828 `:52,83`）；全局 sun 阴影抑制改为世界级引用计数（`:178-183`） |
| `particle-system.js` | **中高** | 纯工厂 `:285`，全部状态局部；`matrix`/`visibility` 已是参数；分片 `prepare()` `:505`；GPU 动画无逐帧上传 | 分类/权重/配额 `:34-36`、高度 `:289`、包围球 `:379`、漂移幅度 `:326-332` 需来自 Adapter；ID 加建筑前缀 |
| `matrix-effect.js` | **中** | 叠加副本 + 自有材质 `:215-233`；周向用世界 XZ `atan2` `:99`；一个材质覆盖一栋的三块表面 | 周向改为局部坐标或 `uBuildingCenter`；`uTotalHeight/uSpan` `:193,27` 按建筑；atlas 注入；每栋一个实例 |
| `mode-controller.js` | **中低（耦合最深）** | 快照插值 `:341-401` 通用；但 Night/Geometry 内部构建器 `:32-188,196-309` 直接消费 Burj 结构 | Night 改吃 `getNightProfile()`；Geometry 改吃 `getWireframe()`；删除 `3.6`/固定楼层/按名字找 `podium`/`spire`/私有 `_facadeGroup` `:366`；每栋覆盖层 + 参与标志 |
| `app-shell.js` | **中（壳层通用，内容单建筑）** | hooks `:43-52`、`_frame()`、`boot()`、`dispose()` 通用；`_initBuilding()` `:474` 只取一个生成器 | 改为遍历世界实例；阴影焦点/范围 `:246,255`、高度回退 `:527,578,628`、场地 `:352-469`、相机清理 `:525-553` 参数化；resize 逐建筑 |
| `burj-generator-stage2-final.js` | **建筑专属，不通用** | Y 形 `YPlanProfile` `:157`、163 层×3.6、27 退台、塔冠、尖塔、裙楼、幕墙 `aFacade` `:1482` | **一行不改**；用 Adapter 包装 |

## 3. 建筑特定常量清单

### 3.1 合理的“建筑内部参数”（不应进入通用引擎）

这些常量位于 `src/config.js` 的 `BURJ_PARAMS`（`:82-169`）与 Generator 内部，描述哈利法塔本身：

| 常量 | 位置 | 性质 |
|---|---|---|
| `totalHeight: 828`、`floorCount: 163`、`floorHeight: 3.6` | `config.js:86,90,91` | 建筑自身尺寸，保留在 Generator/Params |
| `bodyTopY = 163×3.6 ≈ 586.8` | 生成器派生 | 建筑自身，保留 |
| `spire.baseY: 630`、`taperExponent` 等 | `config.js:137-150` | 尖塔参数，保留 |
| `setbacks`（27 次，20→157）、`mechanicalFloors` `[17,18]…[154,156]` | `config.js:109-126` | 建筑自身，保留 |
| `crown`、`base`、`top`、`wingAngles` | `config.js:99-133` | Y 形平面专属，保留 |
| `SURFACE_GROUP` / `FACADE_STYLE` / `FACADE_DEFAULTS` | 生成器 `:31,34,50` | 幕墙实现细节，保留 |

**判定标准**：描述“这栋建筑长什么样”的常量留在建筑侧；描述“引擎如何渲染/演出”的常量必须参数化。

### 3.2 不应存在于通用引擎的硬编码（必须迁移）

| 常量 / 表达式 | 位置 | 当前含义 | 多建筑后果 | 建议处置 |
|---|---|---|---|---|
| `atan(vWorldPos.z, vWorldPos.x)` | `matrix-effect.js:99` | 以世界原点为建筑中心的周向列 | 建筑平移后列相位整体偏移，字符与建筑不对齐 | 改用局部坐标或 `uBuildingCenter`（PROPOSED） |
| `uTotalHeight` fallback `828`、`uSpan=860`、`tailLength=180×4.8=864` | `matrix-effect.js:193,20,27` | 按 828 m 塔调校 | 632 m / 324 m / 443 m 建筑尾迹过长或断档 | 由 Adapter 的 `height/span/tail` 决定 |
| `releaseThreshold(worldPos, totalHeight=828)`，`n=noise3D(x*0.03,y*0.03,z*0.03)` | `dissolve-material.js:46-53,80-84` | 世界 Y 相对 0 + 世界噪声 | 建筑不在 y=0 或高度不同时溶解顺序错误 | 改为 `(localPos, height)`，噪声用局部坐标 |
| `totalHeight = data.totalHeight || 828` | `particle-system.js:289` | 高度回退 | 非 828 建筑缺字段时阈值错误 | Adapter 必需 `getHeight()`，去掉 828 回退 |
| `boundingSphere = Sphere(new Vector3(0,414,0), 1600)` | `particle-system.js:379` | 粒子包围球按 Burj 中心 | 平移后可能错误剔除（现为 `frustumCulled=false` 掩盖） | 由 Adapter bounds 派生 |
| `boundingSphere(0,414,0,1000)` ×3 | `mode-controller.js:72,153,300` | 覆盖层包围球 | 同上 | Adapter bounds |
| `floor * 3.6`、`[17,40,73,109,136,154]`、`<800` / `<828` | `mode-controller.js:36-37,136-137` | 哈利法塔机电层/退台高度 | 其他楼层体系完全没有光带或位置错误 | 由 `getNightProfile()` 提供 |
| `sampleFacade(12000, {seed})`、窗格 `1.5×3.0`、`washHeight=26`、`intensities` | `mode-controller.js:91,97,39-42` | Burj 窗格密度/尺度 | 其他建筑窗格尺寸/数量完全不对 | Adapter 提供窗格采样与尺寸 |
| 按名字找 `'podium'`、`'spire'`，读 `generator.params.spire.radialSegments` | `mode-controller.js:252,266-275` | Burj 子网格命名与 Lathe 顶点布局 | 其他建筑无此结构即跳过线框 | `getWireframe()` 通用线段源 |
| `generator._facadeGroup?.visible`（**私有字段**） | `mode-controller.js:366` | 读生成器内部状态 | 破坏 Adapter 边界 | `get facadeVisible()` 公共 getter |
| `shadow focus (0,414,0)`、`extent = max(260, 828*cos(elev)*0.5+140)`、高度回退 `828` | `app-shell.js:246,255,527,578,628` | Burj 尺寸 | 多建筑阴影范围错误、相机限制错误 | 世界级 bounds 聚合 + 每建筑高度 |
| `_buildCameraClearance()` 高度桶 `step=3.6`、按世界原点半径表 | `app-shell.js:525-553` | 单建筑防穿模 | 多建筑/非塔形不适用 | 每建筑局部碰撞体 + 世界级查询 |
| `CONFIG.building = 'burj-khalifa'`、`CONFIG.camera.target=[0,330,0]` | `config.js:23,63` | 单建筑选择/视角 | 世界入口需要多个实例 | `CONFIG.buildings[]`、世界相机初始位姿 |
| `WEIGHTS/MIN_QUOTAS/MAX_RATIOS`（9 类）、`palette()` 9 色 | `particle-system.js:34-36`、`fragment:108-118` | Burj 构件分类 | 其他建筑类别不同 | Adapter `categories[]` 数据驱动 |
| `radial = normalize(vec3(position.x,0,position.z)+ε)` | `particle-system.js` 顶点着色器 | 以局部原点径向扩散 | 建筑在局部原点则正确；平移由 root 承担则正确 | 保持局部坐标即可（见 §4） |

### 3.3 误报 / 无害字面量

- `this.seed = options.seed ?? 828`（生成器 `:579`，Stage 1 `:253`）：828 只是默认种子数值，与高度无关，保留即可。
- `c=246+n*9`（`:299`）、`0.9+0.07*noise+0.03*rng()`（`:1259`）：材质色调/纹理计算，非建筑尺寸。

## 4. 世界原点假设（重点检查）

| 假设 | 位置 | 现状 | 改造方向 |
|---|---|---|---|
| Matrix 周向以世界原点为中心 | `matrix-effect.js:99` | 建筑必须位于 `(0,0,0)` | 局部坐标 `atan(localZ,localX)`（推荐）或 `uBuildingCenter` |
| 溶解阈值用世界 Y、世界噪声 | `dissolve-material.js:50-52,81-83`、`particle-system.js:358-364` | 地面必须在 y=0、高度 828 | 局部坐标 `(x,y,z)` + 建筑高度/基准 Y |
| 覆盖层包围球中心 `(0,414,0)` | `mode-controller.js:72,153,300`、`particle-system.js:379` | 单建筑居中 | Adapter bounds |
| `getSurfaceGeometries()` / `sampleFacade()` 返回**未施加 `matrixWorld`** 的坐标 | `burj-generator-stage2-final.js:1937,1687-1762`；`particle-system.js:433,493` 对 instanced/entrances 才手动施加 | 生成时 group 为单位变换，local==world | Adapter 明确“采样返回局部坐标”；需要世界坐标时由消费者乘 `root.matrixWorld` |
| 相机防穿模按世界原点半径表 | `app-shell.js:525-553` | 单建筑 | 每建筑局部碰撞体 + 世界查询 |
| 阴影相机以 `(0,414,0)` 为焦点 | `app-shell.js:246` | 单建筑 | 世界 bounds 聚合 |

**推荐约定**：世界原点 = 城市中心地面；每栋建筑 `BuildingInstance.root.position/rotationY/scale` 承载摆放；所有采样与 Shader 计算在局部坐标完成；`matrix`/`visibility`/`particles`/`dissolve` 每栋独立实例。这样即使建筑被平移/旋转，字符列、溶解顺序、粒子散布都保持一致。

## 5. 采样接口适用性

| 接口 | 适用其他建筑？ | 证据与条件 |
|---|---|---|
| `sampleSurface(count, seed)` | **是（最佳通用面采样）** | `burj-generator-stage2-final.js:1971-2006`，只需 `data.surfaces=[{name,geometry}]`；面积加权、确定性。`surfaceIds` 为 `Uint8Array`（最多 256 面）；不含 `matrixWorld` |
| `getSurfaceGeometries()` | **是** | `:1937`，`{name,geometry}`；消费者按名字找 `podium`/`spire`（`mode-controller.js:252,266`）需要 Adapter 别名或通用 `getWireframe()` |
| `sampleFacade(count, options)` | **条件适用** | `:1687-1762` 契约通用，但要求 InstancedMesh 带 `instanceMatrix` + `aFacade=(floor,u,v,style)`（`:1482`）；其他建筑需复刻或 Adapter 重实现；未施加摆放变换 |
| `getFacadeMeshes()` / `setFacadeVisible()` / `getFacadeInfo()` | **契约可用，键名专属** | `:1771-1791,1765`；粒子消费 `fins/trim`；模式消费整体可见性 |
| `getTiers()` / `getSetbackSchedule()` / `getProfileAt()` / `getFloorLevels()` | **仅 Adapter 提供等价物时才可用** | 模式控制器已做 `|| []` / `?.` 保护，但硬编码 `3.6` 与楼层号；Y 形 radii 语义不可复用 |
| `generate()` / `getStats()` / `dispose()` | **是（生命周期契约）** | `:617,1794,1842`；App 已委托 `generator.dispose()`（`app-shell.js:702-706`） |
| `entrances` 采样 | **否（无现成接口）** | `particle-system.js:475` 直接遍历 `group.getObjectByName('entrances')`；其他建筑没有该节点会被跳过，需 Adapter 统一提供 |

## 6. Matrix Shader 如何支持不同形状/高度/位置

**EXISTS**：一个 `createMatrixEffect` 对一栋建筑的三块表面共用一个 ShaderMaterial，周向来自世界 XZ（不依赖各表面 UV）（`matrix-effect.js:99,214-233`）；`offsetGeometry(0.25)` 避免 z-fighting（`:150-166`）；uniform 驱动动画（`:180-198`）。

**PROPOSED 改造**：

1. **坐标**：顶点着色器保留 `transformed = instanceMatrix * position`（`:39-43`），但周向与行坐标改用 `transformed.xz` / `transformed.y`（局部），不再用 `vWorldPos`；这样建筑摆放/旋转自动正确。若需要世界雾化/光照，可另保留 `vWorldPos` varying。
2. **高度/跨度**：`uTotalHeight`、`uSpan`、`uTail`、`columnCount`、`rowHeightMeters` 由 Adapter 的 `height/radius` 计算；例如 `span = height * 1.04`，`tail = ceil(height / rowHeight)`。
3. **映射种类**：`getMatrixMapping()` 返回 `azimuth`（塔楼）、`planar`（悉尼歌剧院等展开面）、`uv`（有可靠 UV 的建筑）；默认 azimuth。
4. **多实例**：每栋一个 `createMatrixEffect` 实例（独立 uniform 与外移几何副本），通过共享注入的 atlas 避免 N 份纹理。禁止用单一材质 + `onBeforeRender` 改 uniform（透明排序下脆弱）。
5. **溶解同步**：`setDissolve(progress)` 保持，但 `uDissolve` 属于该栋自己的材质；与同栋粒子/建筑溶解共用阈值函数（局部版）。

## 7. 粒子系统如何支持多建筑独立演出与全局演出

**EXISTS**：`createParticleSystem` 是纯工厂（`:285`），每实例有自己的 typed arrays、geometry、material、Points、dissolve controller；`matrix`/`visibility` 已是参数（`:285`）；位置是 `uProgress` 的纯函数，中断/反向无跳变。

**PROPOSED**：

- **独立演出**：每栋调用一次 `createParticleSystem({scene, generator: adapterB, renderer, matrix: matrixB, visibility: visibilityB, options})`，得到独立的 `state/progress/uProgress`。
- **类别与配额**：Adapter 提供 `categories[]`（name/weight/minQuota/maxRatio/color），替换 `WEIGHTS/MIN_QUOTAS/MAX_RATIOS`（`:34-36`）与 `palette()`（`:108-118`）。
- **ID 命名空间**：`stableId = buildingId<<24 | category<<16 | index`（或保留 32 位类别+序号并在世界级 key 中加 buildingId）；避免跨建筑碰撞。
- **局部坐标**：粒子目标采样为局部坐标，Points 作为 `root` 子节点；`radial` 用局部 XZ（已满足）；包围球由 Adapter bounds 派生。
- **全局演出**：新增 `WorldShowController`，持有所有建筑的 particle system 引用，提供两种模式：
  - `globalDissolve(progress)`：按建筑权重/距离设置 stagger（例如 `progress_i = clamp((progress - i*Δ)/ (1-(N-1)Δ))`），逐栋调用 `setProgress()`。
  - `focusDissolve(buildingId)`：只操作单栋，其他保持 INTACT。
  - 阴影抑制：世界级引用计数，任一建筑溶解时关闭全局 sun 阴影，全部结束后恢复（替换 `dissolve-material.js:178-183` 的单实例逻辑）。
- **预算**：全局粒子上限（如 200k）按 `importance × 1/distance` 分配给各建筑；超出时降低 `particleCount` 或关闭小建筑粒子。

## 8. Night 与 Geometry 的通用化路径

**现状耦合**（`mode-controller.js`）：`createNightLights` 调用 `sampleFacade(12000)`、退台/`[17,40,73,109,136,154]` 机电层、固定 `1.5×3.0` 窗格、`washHeight=26`；`createGeometryLines` 调用 `getTiers()/getProfileAt()`、按名找 `podium`/`spire`、读 `params.spire.radialSegments` 解析 LatheGeometry 顶点布局（`:252-290`）。

**PROPOSED 通用机制**：将两者改为**消费 Adapter 提供的描述数据**，而不是自己推导：

```
getNightProfile() → {
  windows: {positions:Float32Array, normals:Float32Array, width:number, height:number},
  bands: Float32Array,          // 光带高度（局部 Y）
  wash: {heights:Float32Array, levels:number[], intensities:number[], color:[r,g,b]},
  seed: number
}
getWireframe() → Float32Array    // 局部坐标线段，任意形状
```

- 通用 `createNightLights(profile)` / `createGeometryLines(profile)` 只负责把描述数据变成 InstancedMesh / LineSegments 与透明度过渡；不再知道“楼层/退台/Y 形/尖塔”。
- 哈利法塔 Adapter 用现有的 `sampleFacade/getSetbackSchedule/getProfileAt/getTiers/spire` 逻辑生成这两份数据（逻辑从 `mode-controller.js` 移入 Adapter，行为保持一致）。
- 缺能力的建筑：向量为空 → 对应覆盖层不创建；四模式仍可运行（Day/Matrix 基础模式不受影响）。
- 每栋一个覆盖层组，加入自己的 `root`；受各自 `visibility` 与模式参与标志控制。

## 9. Adapter 保留现有 Generator 的可行性

**结论：可行且低成本。** 关键点：

- Generator 的全部公共方法（`burj-generator-stage2-final.js:565-2086`）已足以让包装层补齐新 API；`API_CONTRACT.md` 已逐项确认。
- `generate()/getStats()/dispose()` 生命周期契约不变；App 的释放顺序（粒子 → 覆盖层 → matrix → generator，`main-stage5.js:112-127`、`app-shell.js:692-706`）保持不变。
- 包装层只做三件事：重命名（`getSurfaceGeometries→getSurfaces`）、补默认值（`height/baseY/bounds/categories/center`）、探测能力（`facade/structure/night/wireframe`）。
- 风险：包装层若把世界坐标与局部坐标混用会引入 0.25 m 级别或更大的错位；必须用 `test/project-structure.test.mjs` 风格的契约测试 + 浏览器逐像素/统计回归锁住“Stage 5 行为零变化”。
- 冻结标签 `stage2-baseline`（`bfdb2d3`）与 `baseline/stage2-accepted/` 永不触碰；Adapter 放在新目录 `src/world/`。

## 10. 架构风险（多建筑叠加）

| 风险 | 量级估算（依据当前实测） | 缓解 |
|---|---|---|
| `sampleSurface` 面积表 | 单建筑约 40 MB（`API_CONTRACT.md:208`）；N 栋线性增长 | 每栋按需构建、共享采样服务、低档只采样部分表面、用完释放 |
| 粒子 typed arrays + GPU buffer | 约 56 B/粒子（`STAGE4_INTEGRATION_PLAN.md:243`）；60k≈3.36 MB/栋，150k≈8.4 MB/栋 | 全局预算、按距离降档、仅激活建筑保持完整粒子 |
| Matrix 外移几何副本 | 每栋复制 tower/spire/podium 顶点（合计约 1.15M 顶点口径的一部分） | 低档降低 `radialSegments`；按需创建，退出 Matrix 不销毁但可降档 |
| 溶解材质克隆 | 每栋 10 个材质克隆（当前实测 `getStats().materials=10`） | 按原材质去重（已实现）；只克隆参与演出的建筑 |
| Night 覆盖层 | 12k 窗格平面 + 35,640 洗墙三角形 + 11,880 线段/栋 | 由 Adapter 缩放数量；零透明度时 `group.visible=false`（已实现） |
| Draw call / 三角形 | 当前单建筑 Day 27 calls / 752,402 三角形（实测） | LOD、视锥剔除、按距离隐藏覆盖层 |
| 阴影贴图与全局光 | 4096² 单张（桌面档）；多建筑需更大范围 | 世界级 bounds 聚合；必要时级联阴影（后续阶段） |
| 全局演出同步 | N 个独立 progress + 一个全局 sun | 世界级引用计数与 stagger 调度 |

## 11. 总体判断

**没有“推倒重来”的必要。** 通用化工作是：新增薄 Adapter + Registry + WorldShell 组合层；把 12 处建筑常量参数化；把 6 处世界原点计算改为局部坐标；把 Night/Geometry 的建筑推导逻辑下沉到 Adapter。每一步都可用现有 18 项 Node 测试与 Stage 5 浏览器回归验证“零视觉变化”。真正的风险不在代码量，而在**坐标合同**与**全局资源/阴影所有权**，必须在 Stage 7 第一步就用契约测试固定下来。

## 12. 补充证据：逐常量扫描与误报排除

第二轮独立逐文件扫描（同一工作树）补充了以下精确证据：

### 12.1 新增关键发现

| 位置 | 代码 | 问题 |
|---|---|---|
| `particle-system.js:261` | `// generator.group 无变换，instanceMatrix 已是世界变换`；`O.set(matrix[o+12…14])` 直接写入 `sink.position` | **显式假设建筑组无变换**。若 Adapter 对 root 施加 position/rotation/scale，则玻璃/翼片粒子落在错误位置，且与 `sampleGeometry()`（`:433` 使用 `matrixWorld`）结果矛盾。必须统一为“Adapter 采样返回局部坐标”。 |
| `app-shell.js:539` | `Math.hypot(pos.getX(i), pos.getZ(i))` | 半径按**世界原点**计算，但顶点是局部坐标；建筑平移后相机防穿模围绕 `(0,0)` 推离。 |
| `app-shell.js:556-572` | `p.y > clearance.height+10`、`Math.floor(p.y/step)`、`Math.hypot(p.x,p.z)` | 相机碰撞模型 = 锚定世界原点、地面 y=0、高度 828 的圆柱；平移/高台/非圆柱平面均失效。 |
| `mode-controller.js:58-61,145` | `getProfileAt()` 的局部 XZ 点被直接写入世界缓冲 | Night 洗墙/光带几何未乘建筑变换，平移后错位。 |
| `burj-generator-stage2-final.js:636`、材质名 `:343,353,360,367` | `group.name='BurjKhalifa'`、`burj-glass` 等 | 品牌名泄漏到场景图/材质名；通用工具不应按这些名字查找。 |
| `index-*.html:7,95,97,105` | `<title>Burj Khalifa …</title>`、`SETBACKS` HUD 标签 | 页面标题与 HUD 语义也绑定单建筑；世界入口需通用标签。 |
| `app-shell.js:737-758` 等 | `window.__burjApp/__burjParticles/__burjModes/...` | 品牌前缀全局；功能通用，但多建筑宿主应命名空间化。 |

### 12.2 误报（确认不需要改）

- `586.8` 只出现在 `config.js:88,100` 的**注释**中，是 `163×3.6` 的派生值，无代码字面量。
- `751,208`、`51,440`、`46k` 在源码中**不存在**，只出现在文档/报告的回归基线里；永远不应写成代码常量。
- `(0,400,0)` 未出现；包围球中心实际是 `(0,414,0)`。
- `particle-system.js:86` 的 `800.0` 是点尺寸透视参数，不是高度；`mode-controller.js:91` 的 `12000` 是采样数量，不是建筑尺寸。
- `matrix-atlas.js:45-46` 的 `0.5`、各类 `0.25/0.75` 是着色器造型/渐变系数，与建筑无关。
- `generator` 的 `seed ?? 828`（`:579`）中的 828 只是默认随机种子数值，与高度无关；但为清晰起见，新建筑应从 Adapter/config 显式传 seed。

### 12.3 按目标建筑的影响速查

| 目标建筑 | 主要失效点 |
|---|---|
| 上海中心大厦（632 m，扭转） | C1–C7、C10、C14 与 B9/B12 的高度/中心/跨度错误；需新生成器（扭转平面），高度派生效果参数 |
| 埃菲尔铁塔（330 m，桁架、无楼层/幕墙） | B5/B11/B13/B14 的类别与幕墙采样不存在；C8/C12 的径向列映射无意义；C13 无光带 |
| 吉隆坡双子塔（两栋 452 m，不同 XZ） | C1–C7、C11 使“两栋各在偏移位置”无法表示；架构当前只支持一个居中 group |
| 悉尼歌剧院（壳体、无竖向塔） | C4–C9 与 B5/B14 隐含竖向塔轴；需不同生成器与不同效果映射 |
| 帝国大厦（381 m，退台但楼层不同） | B5/B9/B10/B12/B13 的楼层数、机电层、3.6 m 步长、414 中心、480 m 上升全部错误 |

**建议的通用边界**：Adapter 提供 `{id, name, height, baseY, center, upAxis, floorHeight, surfaceTags, categoryMap, site, cameraFraming, effectScale}`；引擎据此派生阴影焦点/范围、防穿模桶与中心、溶解基准/顶部、效果跨度/尾迹/上升高度、覆盖层包围球。`generator.group` 的变换必须在所有路径中被尊重（当前 `particle-system.js:261`、`app-shell.js:539`、`matrix-effect.js:99`、`mode-controller.js:58-61/145` 均未做到）。
