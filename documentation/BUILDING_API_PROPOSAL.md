# Building API 提案（Stage 6 设计，PROPOSED）

> 状态：**PROPOSED 设计已通过架构审查**。Stage 6A 步骤 0–1 已获批准；§9 为批准时纳入的补充合同，§3–§7 保留原始设计历史。步骤 2–6 未批准。
> 依据：`documentation/API_CONTRACT.md`（实际源码导出）、`src/burj-generator-stage2-final.js:565-2086`、`src/matrix-effect.js`、`src/particle-system.js`、`src/mode-controller.js`。
> 设计约束：不修改现有 Generator；不改变 Stage 1–5 入口行为；核心接口最小、可选能力显式声明。

## 1. 设计目标

现有 `BUILDING_GENERATORS`（`src/burj-generator-stage2-final.js:2084`）只是一个 `{ 'burj-khalifa': Class }` 映射，主程序通过 `BUILDING_GENERATORS[CONFIG.building]` 取类（`src/app-shell.js:414` 附近）。它只保证静态 `id`、`generate()`、`getStats()`（`API_CONTRACT.md:305`）。多建筑世界需要更强的合同：

- 声明**能力**（有无幕墙、有无退台/截面、有无尖塔、Night/Geometry 数据源）。
- 统一**坐标约定**（采样数据一律在**建筑局部坐标**，世界变换由 `BuildingInstance.root` 提供）。
- 统一**资源所有权**（几何归 Adapter，效果模块只读、只释放自有资源）。
- 允许旧 Generator 通过 **薄包装**适配，零改动接入。

## 2. 三层对象

```
BuildingDefinition（注册表里的静态描述）
   └─ createAdapter(options) → BuildingAdapter（建筑几何能力）
        └─ 被 BuildingInstance 持有，root 加入世界场景

BuildingInstance（世界里的一个摆放实例）
   ├─ root: THREE.Group（position / rotationY / scale，由世界布局设置）
   ├─ adapter: BuildingAdapter
   ├─ mode: 由 WorldModeController 统一驱动
   ├─ effects: { matrix?, particles?, night?, geometry? }（按能力创建）
   └─ lod: 当前档位
```

## 3. BuildingAdapter（必需接口）

| 方法 | 签名 | 语义 / 与现有接口的对应 |
|---|---|---|
| `id` | `string`（实例字段） | `'burj-khalifa'` 等；来自 Generator 静态 `id` |
| `displayName` | `string` | 日志/选择 UI |
| `capabilities` | `object`（只读） | 见 §4；`{ surfaces: true, facade: true, structure: true, night: true, geometry: true, ... }` |
| `generate()` | `() => THREE.Group` | 与现有 `generate()` 一致：生成但不加入场景；内部先 dispose |
| `getRoot()` | `() => THREE.Group` | 返回 `generate()` 的 root；等价于现有 `generator.group` |
| `getStats()` | `() => object` | 至少包含 `id, triangles, vertices, instances, drawCalls, geometries, materials, textures`；现有 `getStats()`（`burj-generator-stage2-final.js:1794`）已基本满足 |
| `getHeight()` | `() => number` | 建筑自身高度（米），对应现有 `data.totalHeight`（`config.js:86`） |
| `getBaseY()` | `() => number` | 建筑局部原点在世界中的基准 Y；单建筑为 0，山地建筑可能非 0 |
| `getBounds()` | `() => {min:[x,y,z], max:[x,y,z]}` | 局部空间包围盒；用于相机约束、选择、LOD 距离 |
| `getSurfaces()` | `() => Array<{id, name, geometry}>` | **替代** `getSurfaceGeometries()`（`:1937`）；返回局部坐标几何，所有权归 Adapter |
| `sampleSurface(count, seed)` | `() => {positions, normals, surfaceIds, count}` | 与现有 `sampleSurface()`（`:1971`）同构，但**保证返回局部坐标**、确定性、面积加权；`surfaceIds` 为数字 ID 数组，不再固定 0/1/2 语义 |
| `dispose()` | `() => void` | 幂等；只释放 Adapter 自有资源；效果模块必须先于它释放 |

**必需数据字段**：`root.name`、`data.totalHeight`/`measuredHeight`（若为兼容旧模块）、静态 `id`/`displayName`。这些在包装层补齐，不要求新建筑 Generator 原样提供。

## 4. 可选能力（按能力探测，缺失即降级）

| capability | 需要的方法 | 现有哈利法塔对应 | 用途 |
|---|---|---|---|
| `facade` | `sampleFacade(count, options)`, `getFacadeMeshes()`, `setFacadeVisible(v, part)`, `getFacadeInfo()` | `:1687, :1771, :1781, :1765` | Night 窗格、粒子玻璃/翼片类别、Matrix 隐藏幕墙 |
| `structure` | `getTiers()`, `getSetbackSchedule()`, `getProfileAt(y)` | `:1941, :1949, :1953` | Geometry 线框、Night 光带/洗墙；仅适合有楼层/退台/截面的塔式建筑 |
| `night` | `getNightProfile()` | 无（现由 `mode-controller.js:32-188` 从 structure + facade 推导） | 提供窗格采样、光带高度、洗墙参数；新建筑可直接给出自己的描述 |
| `geometry`/`wireframe` | `getWireframe()` → `Float32Array`（局部坐标线段） | 无（现由 `mode-controller.js:191-309` 从 tiers/profile/spire 推导） | 任意形状建筑的全息蓝图；避免把 Y-plan 逻辑写入通用模块 |
| `matrixMapping` | `getMatrixMapping()` → `{kind:'azimuth'|'planar'|'uv', columnCount?, axis?}` | 现为 azimuth（世界 XZ `atan2`，`matrix-effect.js:99`） | 塔楼用柱面周向，悉尼歌剧院等可用平面/UV 映射 |
| `lod` | `getLodLevels()` → `[{distance, params}]` | 无 | 按距离切换 `radialSegments`、粒子数、线框密度 |
| `selection` | `getSelectionBounds()` | `getBounds()` | 射线拾取/高亮 |
| `spire` | `getSpireInfo()` | `BURJ_PARAMS.spire`、`config.js:137` | 仅 Geometry 尖塔线框用；可选 |

**降级规则**：没有 `facade` → Night 只显示环境光带或完全跳过窗格，粒子只采样 `getSurfaces()`；没有 `structure` → Geometry 使用 `getWireframe()` 或从 `getSurfaces()` 做通用边线提取；没有 `matrixMapping` → 默认局部 XZ `atan2`。

## 5. 坐标合同（最关键）

- Adapter 所有采样/几何数据使用**建筑局部坐标**：原点在建筑根部地面，Y 向上（米制）。
- `BuildingInstance.root` 承载世界变换：`root.position = worldPos`、`root.rotation.y = heading`、`root.scale`（建议保持 1）。
- 所有效果对象（Matrix 叠加网格、粒子 Points、Night/Geometry 覆盖层）**作为 `root` 的子节点**加入场景，使其 `modelMatrix` 自然包含建筑变换。
- 因此 Shader 内部一律使用**物体空间坐标**（`position` 或 `instanceMatrix * position` 之后、`modelMatrix` 之前的结果）计算：
  - 字符周向：`atan(localZ, localX)`，旋转建筑自动正确（`matrix-effect.js:99` 现用世界坐标，需改）。
  - 溶解阈值：`releaseThreshold(localPos, height)`（`dissolve-material.js:46-53` 现用世界 Y + 828，需改）。
  - 粒子散布方向：以局部 XZ 为径向基准（`particle-system.js` 顶点着色器 `radial = normalize(vec3(position.x,0,position.z)+ε)` 当前已是**局部** position，天然满足；但 `geometry.boundingSphere` 中心写死 `(0,414,0)` 需改）。
- 世界坐标只用于：相机约束、阴影相机、跨建筑选择、雾、场地。世界原点固定为城市中心地面。
- **当前缺陷必须修正**：`particle-system.js:261` 的 `sampleInstanced()` 直接读取 `instanceMatrix` 的平移列并假定 `group` 无变换；`sampleFacade()` / `sampleSurface()` 也不施加 `matrixWorld`（`burj-generator-stage2-final.js:1687,1971`）。Adapter 合同必须明确“采样返回局部坐标”，并要求 `sampleInstanced()` 改为 `mesh.matrixWorld * instanceMatrix`；否则建筑一旦摆放就会与 `sampleGeometry()`（已用 `matrixWorld`）结果冲突。
- 稳定 ID 需增加建筑命名空间：`particle-utils.js:46` 当前为 8 位类别 + 24 位序号，两栋建筑的 `(TOWER,0)` 会碰撞。建议保留实例内 `Uint32`，在世界级 key 上加 `buildingId`（或扩展为 `buildingId<<24 | category<<16 | index`，并压缩序号范围）。

## 6. 与现有 Generator 的桥接（Adapter 实现模板）

```js
// src/world/legacy-adapter.js（草案）
export function wrapLegacyGenerator(generator) {
  return {
    id: generator.constructor.id,
    displayName: generator.constructor.displayName,
    capabilities: {
      surfaces: true, facade: true, structure: true, night: true,
      wireframe: false, matrixMapping: 'azimuth', lod: false
    },
    generate: () => generator.generate(),
    getRoot: () => generator.group,
    getStats: () => generator.getStats(),
    getHeight: () => Number(generator.data?.totalHeight ?? 828),
    getBaseY: () => 0,
    getBounds: () => ({
      min: [-80, 0, -80],
      max: [80, generator.data?.totalHeight ?? 828, 80]
    }), // 初期保守估计；后续可由几何包围盒生成
    getSurfaces: () => generator.getSurfaceGeometries(),
    sampleSurface: (count, seed) => generator.sampleSurface(count, seed),
    sampleFacade: generator.sampleFacade ? (c,o) => generator.sampleFacade(c,o) : undefined,
    getFacadeMeshes: () => generator.getFacadeMeshes(),
    setFacadeVisible: (v,p) => generator.setFacadeVisible(v,p),
    getTiers: () => generator.getTiers(),
    getSetbackSchedule: () => generator.getSetbackSchedule(),
    getProfileAt: (y) => generator.getProfileAt(y),
    dispose: () => generator.dispose()
  };
}
```

要点：`burj-generator-stage2-final.js` **一行不改**；包装层只做重命名/补全默认值/探测能力。旧模块（Stage 3/4/5 入口）继续直接拿 generator，不经过包装层，行为逐像素不变。

## 7. Building Registry（建议）

模块：`src/world/building-registry.js`

```js
// 静态定义
register({
  id: 'burj-khalifa',
  displayName: 'Burj Khalifa · 哈利法塔',
  tags: ['tower', 'landmark', 'spire'],
  createAdapter: (options) => new BurjAdapter(options),   // 内部 wrapLegacyGenerator
  defaultParams: { seed: 20100104, radialSegments: 360 },
  lod: [{ maxDistance: 1200, radialSegments: 360 }, { maxDistance: 4000, radialSegments: 240 }]
});

// 运行期
list()                     // [{id, displayName, tags, capabilities}]
get(id)                    // definition 或 null
create(id, options)        // → BuildingInstance（不含世界放置）
```

兼容：`BUILDING_GENERATORS` 保持原样供 Stage 1–5 使用，不从注册表删除；新注册表通过桥接包装它。

## 8. 迁移检查清单

- [ ] 旧 Generator 无需改动即可被 `wrapLegacyGenerator` 包装。
- [ ] 包装后的 Adapter 通过现有 Stage 5 全部测试（四模式 + 演出 + 18 项 Node 测试）。
- [ ] 第二栋建筑的 Adapter 可以只实现必需接口，Day/Matrix 基础模式可用。
- [ ] 缺失 `facade` / `structure` 时，Night/Geometry 不抛异常。
- [ ] 所有采样数据均为局部坐标，世界变换只存在于 `BuildingInstance.root`。
- [ ] 注册表支持按 id 查询能力，世界入口可据此决定创建哪些覆盖层。

## 9. Stage 6A 补充合同（批准时纳入，保留上文设计历史）

### 9.1 三种坐标空间

| 空间 | 定义 | 用途 |
|---|---|---|
| Geometry Local | 生成器原始几何坐标，未经 `instanceMatrix` | 单位构件几何、顶点属性 |
| Building Local | 建筑根部局部坐标；`instanceMatrix` 把 Geometry Local 变换到此空间 | Matrix / Dissolve / Particle 等建筑级效果、采样、包围盒 |
| World | 城市世界坐标；`root.matrixWorld` 把 Building Local 变换到此空间 | 城市布局、世界扫描、相机、光照、选择 |

转换规则：`world = root.matrixWorld * buildingLocal`；`buildingLocal = instanceMatrix * geometryLocal`（实例网格）。法线用 `getNormalMatrix(matrixWorld * instanceMatrix)`，不得假设均匀缩放。第一版只支持平移与绕 Y 旋转，**不支持非均匀缩放**。逆变换用 `root.matrixWorld` 的逆矩阵，不得简单“减去建筑中心”替代。

### 9.2 建筑类型与实例

- `typeId`：建筑类型（注册表中的静态键，如 `burj-khalifa`）。
- `instanceId`：世界实例的唯一 id，同类型可有多个实例；粒子稳定 ID 使用实例内局部 ID + 世界级 `instanceId` 键，**不得把建筑数字前缀塞进单个 Float32 值**（24 位尾数会碰撞）。
- Registry 只负责类型注册、工厂、查询与重复注册保护；World 负责实例创建、摆放、生命周期。

### 9.3 核心必需能力与可选扩展

必需：`generate()`、`getRoot()`、`getStats()`、`getSurfaces()`、`sampleSurface()`、`getHeight()`、`getBounds()`、`dispose()`、`typeId`。可选：`facade`、`structure`、`night`、`wireframe`、`matrixMapping`、`lod`、`selection`、`spire`。缺失可选能力时返回空结果或不创建对应覆盖层；**不得用 Burj 专用算法兜底**。

### 9.4 资源与可变性

- `generate()` 返回对象归建筑实例所有；调用方可摆放 root，但不得修改生成器内部几何/材质。
- `dispose()` 幂等；效果模块先于建筑释放；共享 atlas / 噪声 GLSL 由世界级所有者管理，建筑只持有引用。
- 重复初始化必须先释放旧资源；返回数组的拷贝语义按各方法合同，调用方不得假设可写。

### 9.5 状态所有权

- WorldShell 唯一拥有 Renderer、Scene、Camera 与主循环。
- 世界环境控制器管理天空、曝光、环境反射与光照；单建筑视觉模块不得直接修改全局环境。
- 阴影优先单建筑控制；必须禁用全局阴影时用幂等令牌引用计数，最后一个释放者恢复。
- 演出期间锁定相关 LOD 与粒子目标；LOD 依据屏幕投影尺寸、选择状态与演出状态。

### 9.6 性能预算契约（本阶段只定义，不实现）

全局预算指标：几何、实例、粒子、纹理、阴影、Draw Calls、CPU 帧时间、GPU 帧时间。Stage 6A 只保留字段与接口位置，不实现分配器。

## 10. Stage 6A.1 审查澄清

- **完整变换链**：`geometryPointToBuildingLocal(local, buildingMatrixWorld, meshMatrixWorld, instanceMatrix)` 使用 `inverseBuildingMatrixWorld × mesh.matrixWorld × instanceMatrix`；非实例几何省略 `instanceMatrix`。`meshMatrixWorld` 参数必须是 mesh 的世界矩阵。法线使用同一线性部分的逆转置。
- **缩放**：首版完全禁止建筑缩放（含 uniform scale），`normalizePlacement()` 拒绝任何 `scale !== [1,1,1]`；不存在模糊的“均匀缩放可用”语义。实例矩阵自身的缩放由逆转置规则处理。
- **Bounds**：`getBounds()` 默认返回保守设计边界（非真实几何、非工程尺寸）；`getBounds({precise:true})` 遍历表面顶点并换算到 Building Local，首版不展开实例几何。每次调用即时计算；`dispose()` 后引用失效。
- **所有权**：Adapter 标记为 `ownership:'borrowed'`；同一 Generator 可被多个 Adapter 包装，但各自 `dispose()` 会重复委托，调用方需避免。Registry 只保留类型定义、`usedInstanceIds` 与工厂，不长期持有实例对象；`instanceId` 当前不可重用，工厂失败会释放预留 id。
- **能力语义**：`night/wireframe/spire/matrixMapping` 的 false/null 表示未提供通用专用数据或通用实现，**不等于禁用功能**；Stage 5 仍使用 Generator 的 Burj 专用四模式路径。建筑数据能力与通用视觉能力分别声明。
- **锁分级**：永久冻结锁（stage2 标签、Generator 哈希）、阶段性源码锁（视觉模块相对 stage5-accepted 零改动）、行为回归测试（四模式/演出/Day 统计）三类；6B 中仅获授权模块的阶段性锁可调整，其余不得削弱。

## 11. 审查前置修正（Stage 6B.2 前）

- **所有权**：`wrapLegacyGenerator(generator, {owned})` 只有 `owned:true` 时 `dispose()` 才释放 Generator；`borrowed` 绝不释放外部 Generator。Registry 工厂默认 `ownsInstances:true` 并要求 Adapter 为 owned；包装 Stage 5 已有 Generator 时须显式 `ownsInstances:false`。同一 Generator 不允许两个 owned Adapter（`WeakSet` 保护）。工厂部分创建失败时，owned Adapter 自行清理，Registry 释放预留 instanceId。
- **Bounds**：80 m 保守边界仅作为 `burj-khalifa` 专用配置；通用建筑默认从表面几何计算。`precise:true` 当前只遍历表面顶点，不是完整可渲染边界，不展开 instanceMatrix；完整实例化边界留待 LOD/Selection 阶段。
- **高度归一化**：统一 `normalizedHeight = (localY - baseY) / height`；`baseY` 默认 0（旧 Burj 行为不变）；非法 baseY 回退 0，非法/零高度回退 828，超出范围钳制到 `[0,1]`。Matrix 与 Dissolve 共用该规则。
- **已知阶段**：Stage 1 归档入口标记 `KNOWN_FAIL`，不修改历史归档。Stage 6A.1 / 6B.1 commit 分别为 `2f50399` / `9a9e73b`。
