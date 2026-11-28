# Burj Khalifa Matrix — API 接口合同（Stage 2 基线）

> 本文档描述的接口全部来源于 `src/burj-generator-stage2-final.js` 与 `src/config.js` 的实际代码。
> 凡是用户问及但源码中不存在的接口，均明确标记为 **NOT_IMPLEMENTED**，不做任何猜测。
> 对 Stage 1（`src/burj-generator.js`）的差异逐项列出。

状态标记：**IMPLEMENTED / USER_VERIFIED / NEEDS_VERIFICATION / PROPOSED / DEFECT / NOT_IMPLEMENTED**

---

## 1. 接口总览

### 1.1 `BurjKhalifaGenerator`（Stage 2）

| 接口 | 状态 | 主程序是否调用 | Stage 1 是否存在 |
|---|---|---|---|
| `constructor(options)` | IMPLEMENTED / USER_VERIFIED | 是 | 是（options 更少） |
| `generate()` | IMPLEMENTED / USER_VERIFIED | 是 | 是 |
| `build()` | **NOT_IMPLEMENTED** | — | 否 |
| `getStats()` | IMPLEMENTED / USER_VERIFIED（仅 triangles、vertices 字段被读取） | 是 | 是（**返回结构不同**） |
| `getSurfaceGeometries()` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 是 |
| `getTiers()` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 是 |
| `getSetbackSchedule()` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 是 |
| `getProfileAt(y)` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 是 |
| `sampleSurface(count, seed)` | IMPLEMENTED / **DEFECT** | 否 | 是（Stage 1 中可用） |
| `getFacadeMeshes()` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 否（Stage 2 新增） |
| `sampleFacade(count, options)` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 否（Stage 2 新增） |
| `setFacadeVisible(visible, part)` | IMPLEMENTED / NEEDS_VERIFICATION | 否 | 否（Stage 2 新增） |
| `getFacadeInfo()` | IMPLEMENTED / NEEDS_VERIFICATION（未在问询列表中，但实际存在） | 否 | 否 |
| `dispose()` | IMPLEMENTED / NEEDS_VERIFICATION（只在页面卸载或初始化失败时调用） | 条件调用 | 是（实现不同） |
| `getFloorLevels()` | **Stage 2 中不存在（回归）** | — | 是 |
| 静态 `id` / `displayName` | IMPLEMENTED / USER_VERIFIED（用于注册表和日志） | 是 | 是 |

### 1.2 模块导出

| 导出 | 文件 | 状态 |
|---|---|---|
| `BurjKhalifaGenerator` | generator | IMPLEMENTED |
| `BUILDING_GENERATORS` | generator | IMPLEMENTED / USER_VERIFIED |
| `SURFACE_GROUP` | generator | IMPLEMENTED |
| `FACADE_STYLE` | generator（Stage 2 新增） | IMPLEMENTED |
| `FACADE_DEFAULTS` | generator（Stage 2 新增） | IMPLEMENTED |
| `YPlanProfile` | generator | IMPLEMENTED |
| `THREE_VERSION` | config | IMPLEMENTED（无使用方） |
| `CONFIG` | config | IMPLEMENTED / USER_VERIFIED |
| `BURJ_PARAMS` | config | IMPLEMENTED / USER_VERIFIED |
| `createRng` | config | IMPLEMENTED / USER_VERIFIED |

未导出的内部类：`MeshAccumulator`、`InstanceBuffer`、各类 `*_ESTIMATE` 常量和辅助函数。外部模块**不得**依赖这些内部实现。

---

## 2. `BurjKhalifaGenerator` 逐项合同

### 2.1 `constructor(options = {})`

**状态**：IMPLEMENTED / USER_VERIFIED（主程序只传入 `seed` 和 `radialSegments`）

| 参数 | 类型 | 默认值 | 处理方式 | 验证状态 |
|---|---|---|---|---|
| `options.params` | object | `BURJ_PARAMS` | 直接引用，不拷贝 | 默认值路径已验证 |
| `options.seed` | number | 828 | `>>> 0` 转为无符号 32 位整数 | 已验证（主程序传入 20100104） |
| `options.radialSegments` | number | 360 | `max(96, round(v))` | 已验证（360 或 240） |
| `options.materials` | object | null | 作为外部材质集合；缺失的键由生成器补全 | NEEDS_VERIFICATION |
| `options.facade` | object | — | 合并顺序：`FACADE_DEFAULTS` ← `params.facade` ← `options.facade`（**浅合并**） | NEEDS_VERIFICATION |
| `options.facadeDetail` | number | `radialSegments < 300 ? 0.75 : 1.0` | 限制在 `[0.35, 2]` | 默认值路径已验证 |

**构造时设置的实例字段**（非正式接口，可以读取，不建议写入）：
`params, seed, radialSegments, materials, facade, facadeDetail, bodyTopY (= floorCount × floorHeight), wingAngles (弧度数组), group = null, data = null, profile = null`

**注意事项**：
- `FACADE_DEFAULTS` 只做了浅冻结。`this.facade.finMajor` 等嵌套对象与 `FACADE_DEFAULTS.finMajor` 是**同一个引用**，修改 `generator.facade.finMajor.width` 会污染全局默认值。
- `BURJ_PARAMS` 中没有 `facade` 字段，因此 `params.facade` 实际总是 `undefined`。
- 构造函数不创建任何 GPU 资源。

### 2.2 `generate()`

**状态**：IMPLEMENTED / USER_VERIFIED

| 项 | 内容 |
|---|---|
| 参数 | 无 |
| 返回值 | `THREE.Group`，name 为 `'BurjKhalifa'`，子节点依次为 `podium, tower, spire, entrances, facade` |
| 前置条件 | 无（内部会先调用 `dispose()`） |
| 副作用 | 创建材质、纹理、几何；填充 `this.group`、`this.data`、`this.profile`；填充内部缓存 `_surfaceCache`（环数组）、`_facadeMeshes`、`_facadeSource`、`_facadeSampleCache` 等 |
| 场景挂载 | **不会**自动加入场景，由调用方执行 `scene.add()` |
| 同步性 | 完全同步，CPU 密集 |
| 警告 | 当 `|measuredHeight − totalHeight| > 0.01` 时输出 `console.warn` |
| 重复调用 | 设计上安全（先 dispose 再重建），NEEDS_VERIFICATION |

### 2.3 `build()`

**状态**：**NOT_IMPLEMENTED**

`BurjKhalifaGenerator` 类没有 `build` 方法。源码中唯一的 `build()` 是内部类 `MeshAccumulator.prototype.build()`，该类未导出，不属于公共 API。任何调用 `generator.build()` 的代码都会抛出 `TypeError: generator.build is not a function`。

### 2.4 `getStats()`

**状态**：IMPLEMENTED / USER_VERIFIED（`triangles` 和 `vertices` 被主程序读取并显示或记录）；其余字段 NEEDS_VERIFICATION

**返回结构（Stage 2）**：

| 字段 | 类型 | 含义 | 生成前的值 |
|---|---|---|---|
| `generated` | boolean | `!!this.group` | false |
| `meshes` | number | 非实例 Mesh 数 | 0 |
| `instancedMeshes` | number | InstancedMesh 数 | 0 |
| `instances` | number | 实例总数 | 0 |
| `drawCalls` | number | **估算值**：多材质网格按 groups 数计，其他网格计 1 | 0 |
| `triangles` | number | 三角形数（实例构件 × count），四舍五入 | 0 |
| `vertices` | number | 顶点数（实例构件 × count） | 0 |
| `geometries` | number | `_geometries.length` | 0 |
| `materials` | number | group 中出现的不同材质数 | 0 |
| `textures` | number | `_textures.length` | 0 |
| `facade` | object \| null | `data.facade.counts` 的浅拷贝 | null |

**静态推导的期望值**（全部为 NEEDS_VERIFICATION）：`meshes = 13`（tower、spire、podium、3 个雨棚、6 根立柱、trim）、`instancedMeshes = 4`、`geometries = 10`、`materials = 10`、`textures = 3`、`drawCalls = 21`（tower 3 + podium 3 + spire 1 + 雨棚 3 + 立柱 6 + trim 1 + 实例网格 4）。`drawCalls` 不包含阴影通道、视锥剔除、天空和场地。

**与 Stage 1 不兼容**：Stage 1 返回 `{id, height, bodyTopY, floors, setbacks, tiers, triangles, vertices}`。Stage 2 中 `id / height / bodyTopY / floors / setbacks / tiers` **全部缺失**。替代数据源为 `generator.data`。

### 2.5 `getSurfaceGeometries()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 项 | 内容 |
|---|---|
| 返回值 | 生成后为 `Array<{name: 'tower'\|'spire'\|'podium', geometry: THREE.BufferGeometry}>`，否则为 `[]` |
| 拷贝深度 | 数组浅拷贝；元素对象和 geometry 都是**生成器持有的实时引用** |
| 所有权 | 几何体归生成器所有，调用方**不得** `dispose()` 或修改属性；`generator.dispose()` 之后这些引用失效 |

各几何体的属性：

| name | 属性 | 索引 | groups |
|---|---|---|---|
| tower | position(3), normal(3), uv(2), color(3), aFloor(1) | Uint32 | 0=GLASS, 1=MECHANICAL, 2=ROOF |
| spire | position, normal, uv（LatheGeometry 自带） | 有 | 无 |
| podium | position, normal, uv, color, aFloor（全部为 −2） | Uint32 | 0=GLASS, 1=石材(MECHANICAL 槽), 2=ROOF |

注意：幕墙几何**不在**此列表中，需要通过 `getFacadeMeshes()` 获取。

### 2.6 `getTiers()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

- 返回 `data.tiers` 中每个元素的浅拷贝，`wingLengths` 做了数组拷贝；
- **`ringYs` 未拷贝**，与 `data.tiers[i].ringYs` 是同一个数组，调用方修改会污染 `data`；
- 不包含 `ringFloors`（只存在于内部的 `data._tiersInternal`）；
- 未生成时返回 `[]`。

元素字段见 DATA CONTRACT（§4.3）。

### 2.7 `getSetbackSchedule()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

- 返回 `data.setbacks` 每个元素的浅拷贝（字段都是原始类型，因此等同于深拷贝）；
- 元素字段：`{index, floor, y, wing, lengthBefore, lengthAfter}`；
- 未生成时返回 `[]`；
- 期望长度为 27（静态推导）。

### 2.8 `getProfileAt(y)`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 项 | 内容 |
|---|---|
| 参数 | `y: number`（世界坐标高度，单位米） |
| 查找规则 | 在 `data._tiersInternal` 中找**第一个**满足 `y0 ≤ y ≤ y1` 的 tier；在交界高度处返回**下方** tier |
| 返回 null 的情况 | 未生成；`y < 0`；`y > 630`（尖塔区间）；裙楼不属于任何 tier，`y = 0…10.5` 返回的是**塔身**截面，不是裙楼截面 |
| 返回值 | `{y, tierIndex, kind: 'body'\|'crown', section: {wingLengths(拷贝), wingHalfWidth, coreRadius}, radii: Float32Array(N), points: Float32Array(2N) [x0,z0,x1,z1…], normals: Float32Array(2N)}` |
| 拷贝 | 每次调用都新建数组，可以安全修改 |
| 依赖 | `this.profile`、`this._sectionAt` |

### 2.9 `sampleSurface(count, seed = this.seed + 1013)`

**状态**：IMPLEMENTED / **DEFECT（静态分析高置信度）**

**设计意图**（继承自 Stage 1）：在 tower/spire/podium 三个表面上按面积加权确定性采样，返回 `{positions: Float32Array(3n), normals: Float32Array(3n), surfaceIds: Uint8Array(n), count: n}`。

**缺陷推导**：
1. `_buildTower()` 执行 `this._surfaceCache = tiers.map(t => t.ringYs.map(y => this._ringAt(t, y)))`，把**截面环的二维数组**写入了 `_surfaceCache`；
2. `generate()` 结束后没有清空该字段；
3. `_getSurfaceCache()` 的第一行是 `if (this._surfaceCache) return this._surfaceCache;`，于是直接返回了环数组；
4. `sampleSurface` 解构 `{tri, faceNormals, cdf, sid, total, triCount}`，数组上没有这些属性，全部为 `undefined`；
5. 当 `n > 0` 时：`target = NaN`，`hi = NaN`，二分循环不执行，`lo = 0`，随后读取 `tri[0]` → 抛出 **`TypeError: Cannot read properties of undefined (reading '0')`**。

**实际行为表**：

| 调用 | 结果 |
|---|---|
| 未生成时调用 | 抛出 `Error('…请先调用 generate()')`（符合设计） |
| 生成后 `sampleSurface(0)` | 返回长度为 0 的数组，不报错 |
| 生成后 `sampleSurface(n>0)` | **抛出 TypeError** |

**结论**：Stage 2 中该接口**不可用**。Stage 3 不得依赖它。修复方案（PROPOSED，本次不实施）：把 `_buildTower` 中的环缓存重命名为独立字段（例如 `_ringCache`），并让 `_buildFacade` 读取新字段。

### 2.10 `getFacadeMeshes()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 项 | 内容 |
|---|---|
| 返回值 | 生成后为 `{glass?, podiumGlass?, louvres?, fins?, trim?}` 的浅拷贝（只包含实际生成的键）；否则为 `null` |
| 元素类型 | glass / podiumGlass / louvres / fins 为 `THREE.InstancedMesh`；trim 为 `THREE.Mesh` |
| 所有权 | 网格、几何、实例属性都归生成器所有。调用方可以读取，也可以引用其 geometry 创建新网格，但**不得**调用 dispose，也不得修改 `instanceMatrix` |
| 共享材质 | glass 与 podiumGlass 共用 `facadeGlass`；fins 与 trim 共用 `facadeMetal` |

### 2.11 `sampleFacade(count, options = {})`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `count` | number | — | `max(0, floor(count \|\| 0))` |
| `options.seed` | number | `seed ^ 0x9e3779b9` | `>>> 0` |
| `options.styles` | number[] | null（采样全部） | 按 `aFacade.w` 过滤 |
| `options.offset` | number | 0.05 | 沿实例 Z 列（归一化后）外移的距离 |

**采样源**：只包含 `glass`、`podiumGlass`、`louvres` 三类网格。**fins 和 trim 不参与采样。**

**返回值**：

| 情况 | 返回 |
|---|---|
| 未生成或已 dispose | `null` |
| `n = 0`，或过滤后没有实例 | `{count: 0, positions, normals, floors, styles}`（数组长度按 n 分配，在过滤为空时长度不为 0 但内容全为 0） |
| 正常情况 | `{count: n, positions: Float32Array(3n), normals: Float32Array(3n), floors: Float32Array(n), styles: Float32Array(n)}` |

**语义细节**：
- 按 `|X × Y|`（实例平面面积）加权；
- 采样点为 `O + X·(u − 0.5) + Y·v + Ẑ·offset`，其中 u、v ∈ [0,1)；
- 对玻璃来说，采样点位于玻璃面上；对百叶来说，采样点位于百叶单元的**背平面**（z=0），而不是叶片外表面，只是近似位置；
- 法线为实例 Z 列归一化的结果。玻璃的法线包含倾角扰动；
- `floors` 取自 `aFacade.x`（塔冠 −1，裙楼 −2），`styles` 取自 `aFacade.w`；
- 返回结果和 Stage 1 的 `sampleSurface` 风格不同：没有 `surfaceIds`，`styles` 是 Float32Array；
- 面积累积表按 styles 组合缓存在 `_facadeSampleCache`（Map）中；不同的数组写法（例如 `[0,0]` 与 `[0]`）会产生不同的键。

**错误语义不一致**：`sampleSurface` 在未生成时抛出异常，`sampleFacade` 则返回 `null`。

### 2.12 `setFacadeVisible(visible = true, part)`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 参数 | 说明 |
|---|---|
| `visible` | 转换为布尔值 |
| `part` | 省略或为 null 时作用于整个 `facade` Group；否则为 `'glass' \| 'podiumGlass' \| 'louvres' \| 'fins' \| 'trim'` 之一 |

返回值：成功为 `true`；未生成，或指定的 part 不存在时为 `false`。只修改 `Object3D.visible`，不释放任何资源。

注意：隐藏幕墙后，被遮挡的 tower 玻璃墙（`glass` 材质）会直接暴露出来，外观会明显变化。

### 2.13 `getFacadeInfo()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION（不在问询列表中，但实际存在）

返回 `data.facade` 的 JSON 深拷贝；未生成时返回 `null`。结构见 DATA CONTRACT §4.6。

### 2.14 `dispose()`

**状态**：IMPLEMENTED / NEEDS_VERIFICATION

| 项 | 内容 |
|---|---|
| 释放对象 | 幕墙 InstancedMesh（`mesh.dispose()`）、`_geometries` 中的全部几何、`_ownedMaterialKeys` 中的材质、`_textures` |
| 不释放 | 外部传入的材质；场景本身 |
| 结束状态 | `group / data / 各类缓存 = null`；`materials = _externalMaterials`；`profile` **保留** |
| 幂等性 | 可以重复调用（第二次调用时各集合已为空） |
| 调用方责任 | 调用后不得再使用通过 getter 获得的几何或网格引用 |

### 2.15 `getFloorLevels()`

**状态**：**Stage 2 中不存在（回归）**

Stage 1 实现为 `data.floorLevels.slice()`。Stage 2 删除了该方法，但 `data.floorLevels` 字段仍然存在。替代方案：直接读取 `generator.data.floorLevels`（实时引用，不得修改）。

---

## 3. 其他导出

### 3.1 `BUILDING_GENERATORS`

- 类型：`Object.freeze({ 'burj-khalifa': BurjKhalifaGenerator })`
- 使用方：主程序通过 `BUILDING_GENERATORS[CONFIG.building]` 获取生成器类
- 状态：IMPLEMENTED / USER_VERIFIED
- 合同：注册表中的类必须提供静态 `id`，以及 `generate()` 和 `getStats()`。主程序还会读取 `displayName` 或 `id` 作为日志名称。

### 3.2 `SURFACE_GROUP`

- 值：`Object.freeze({ GLASS: 0, MECHANICAL: 1, ROOF: 2 })`
- 含义：**材质槽位索引**，不是严格的语义分类：
  - tower：0=玻璃、1=机电层**和塔冠**、2=平台和顶盖；
  - podium：0=玻璃、1=**石材**（基座和压顶）、2=屋面；
  - trim（MeshAccumulator(1)）：只有组 0。
- 状态：IMPLEMENTED

### 3.3 `FACADE_STYLE`

- 值：`Object.freeze({ TOWER_GLASS: 0, PODIUM_GLASS: 1, MECH_LOUVRE: 2, CROWN_LOUVRE: 3 })`
- 写入位置：`aFacade.w`
- **重要**：fins 也会写入 style（塔身翼片为 0，塔冠翼片为 3，裙楼翼片为 1）。**仅凭 style 无法区分“玻璃”和“翼片”**，必须结合所属网格判断。
- 状态：IMPLEMENTED

### 3.4 `FACADE_DEFAULTS`

浅冻结对象，所有数值均为估算：

| 键 | 值 | 用途 |
|---|---|---|
| bayWidth | 1.55 | 塔身单元宽度 |
| crownBayWidth | 1.2 | 塔冠单元宽度 |
| podiumBayWidth | 3.0 | 裙楼单元宽度 |
| podiumLiteHeight | 4.0 | 裙楼单片玻璃最大高度 |
| glassOffset | 0.1 | 玻璃外移量 |
| transomHeight / Inner / Outer | 0.38 / 0.02 / 0.22 | 横梁 |
| finMajor | {width 0.13, depth 0.46} | 主翼片 |
| finMinor | {width 0.07, depth 0.17} | 次翼片 |
| finMajorEvery | 2 | 主翼片间隔 |
| crownFin | {0.16, 0.85} | 塔冠翼片 |
| podiumFin | {0.12, 0.22} | 裙楼竖框 |
| louvreOffset / louvreDepth / louvreSlats | 0.06 / 0.22 / 7 | 百叶 |
| parapet | {height 1.15, outer 0.18, inner 0.32, minTerrace 1.2} | 女儿墙 |
| panelTiltJitter | 0.0035 | 玻璃法线扰动 |

状态：IMPLEMENTED。注意嵌套对象没有被冻结（见 §2.1）。

### 3.5 `YPlanProfile`

| 成员 | 签名 | 说明 |
|---|---|---|
| constructor | `(radialSegments, wingAnglesRad, smoothing)` | 预计算 `cosT/sinT`（Float64Array）、`wingCos/wingSin` |
| 字段 | `N, p, cosT, sinT, wingCos, wingSin` | 公开字段 |
| static `wingRadius` | `(cosA, sinA, L, w) → number` | 单翼边界距离；无交点时返回 0 |
| `evaluate` | `(section {wingLengths, wingHalfWidth, coreRadius}, out?) → Float32Array(N)` | 截面半径 |
| `normals` | `(radii, out?) → Float32Array(2N)` | 水平外法线 |
| `toPoints` | `(radii, out?) → Float32Array(2N)` | XZ 交错点序列 |

状态：IMPLEMENTED。Stage 1 和 Stage 2 的实现逐行一致。

### 3.6 `config.js`

| 导出 | 说明 |
|---|---|
| `THREE_VERSION` | `'0.160.0'`，没有使用方 |
| `CONFIG` | 运行配置：seed、building、quality（根据 pointer: coarse 判定）、geometry.radialSegments、render、environment、camera、site |
| `BURJ_PARAMS` | 建筑参数。**Stage 2 生成器不读取 `spire` 和 `podium` 子对象**；Stage 1 会读取 |
| `createRng(seed)` | mulberry32 算法，返回 `() => [0,1)` |

---

## 4. DATA CONTRACT

### 4.1 `generator.data`（生成后存在，dispose 后为 null）

| 字段 | 类型 | 来源与用途 | 拷贝性质 |
|---|---|---|---|
| `id` | string | `'burj-khalifa'` | 值 |
| `totalHeight` | number | `params.totalHeight`（828）；HUD 和相机限制使用 | 值 |
| `measuredHeight` | number | `spireGeometry.boundingBox.max.y`，理论值 828 | 值 |
| `bodyTopY` | number | 163 × 3.6 ≈ 586.8（浮点结果可能为 586.8000000000001） | 值 |
| `floorLevels` | Float32Array(164) | `f × 3.6` | 实时引用 |
| `wingAnglesRad` | number[3] | [π/2, −π/6, −5π/6] | 拷贝 |
| `radialSegments` | number | 360 / 240 | 值 |
| `setbacks` | object[] | 见 §4.4 | **与内部共享引用** |
| `tiers` | object[] | 见 §4.3（不含 ringFloors） | 生成时拷贝 |
| `_tiersInternal` | object[] | 内部使用，包含 `ringFloors` | 内部引用，不得依赖 |
| `surfaces` | `{name, geometry}[]` | tower / spire / podium | 实时引用 |
| `facade` | object | 见 §4.6 | 生成时构建 |

### 4.2 `buildingStats`（`App.buildingStats = generator.getStats()`）

Stage 2 字段见 §2.4。App 只读取 `triangles`（MODEL TRIS、日志）和 `vertices`（日志）。HUD 的 HEIGHT 和 SETBACKS 来自 `generator.data`，**不是** buildingStats。

### 4.3 tiers 元素

| 字段 | 类型 | body | crown |
|---|---|---|---|
| index | number | 0…27 | 28…30 |
| kind | string | `'body'` | `'crown'` |
| y0 / y1 | number | f0×3.6 / f1×3.6 | 586.8 起累加 |
| floor0 / floor1 | number | 楼层号 | −1 / −1 |
| wingLengths | number[3] | 当前三翼长度 | 塔冠配置值 |
| halfWidth0 / halfWidth1 | number | 两端收分值（实际截面使用连续收分） | 配置值 |
| core0 / core1 | number | 同上 | 配置值 |
| ringYs | number[] | 每层一个 | n+1 个 |
| ringFloors（仅内部） | number[] | 楼层号 | 全部为 −1 |

### 4.4 setbacks 元素

`{index: 0…26, floor: 20…157, y: floor×3.6, wing: 0|1|2, lengthBefore: number, lengthAfter: number}`

### 4.5 facade meshes

| 键 | 类型 | name | 材质 | 单位几何（顶点/三角形） | 实例属性 | castShadow | receiveShadow |
|---|---|---|---|---|---|---|---|
| glass | InstancedMesh | facade-glass | facadeGlass | Plane 4 / 2 | instanceMatrix, instanceColor(vec3), aFacade(vec4) | false | true |
| podiumGlass | InstancedMesh | facade-podium-glass | facadeGlass | Plane 4 / 2 | 同上 | false | true |
| louvres | InstancedMesh | facade-louvres | facadeLouvre | 百叶 28 / 14 | 同上 | false | true |
| fins | InstancedMesh | facade-fins | facadeMetal | 翼片 26 / 14 | 同上 | false | true |
| trim | Mesh | facade-trim | facadeMetal | MeshAccumulator：position, normal, uv, color, aFloor, index，组 0 | — | true | true |

**aFacade（vec4）**：`x = floor`、`y = b/nb`（tier 内周向 0–1）、`z = y0/828`、`w = FACADE_STYLE`。

**单位几何 UV**：
- 玻璃（PlaneGeometry 平移后保留原始 UV）：(0,0)–(1,1) 覆盖整块面板，可以直接作为面板内坐标；
- 百叶：`u ∈ {0,1}`，`v = 叶片高度位置`；
- 翼片：`u = 截面周长归一化`，`v = 0/1`。

**instanceColor**：玻璃为 `t·(0.97, 0.99, 1.0)`，其中 `t ≈ 0.9–1.0`；百叶和翼片为灰度值 0.9–1.0。

### 4.6 `data.facade`（`facade.info`）

```
{
  detail: number,                       // facadeDetail
  params: object,                       // this.facade 的 JSON 深拷贝
  styles: {TOWER_GLASS:0, PODIUM_GLASS:1, MECH_LOUVRE:2, CROWN_LOUVRE:3},
  tiers: [{index, kind, bays, bands, bayWidthBottom, bayWidthTop}],
  podium: {bays, rows, bayWidth, liteHeight} | null,
  counts: {glass, podiumGlass, louvres, fins, trimTriangles},
  totalInstances: number                // 四类实例之和
}
```

实例数量的具体数值没有静态推导出精确值，需要在运行时记录（NEEDS_VERIFICATION，见基线报告）。

### 4.7 `sampleSurface` 返回结构（设计值，Stage 2 中有缺陷）

`{positions: Float32Array(3n), normals: Float32Array(3n)（面法线）, surfaceIds: Uint8Array(n)（0=tower, 1=spire, 2=podium）, count: n}`

### 4.8 `sampleFacade` 返回结构

`{count: n, positions: Float32Array(3n), normals: Float32Array(3n), floors: Float32Array(n), styles: Float32Array(n)}` 或 `null`

---

## 5. 资源所有权合同

| 资源 | 所有者 | 释放方 | 外部可以做的事 |
|---|---|---|---|
| 生成器创建的几何（10 个） | 生成器 | `generator.dispose()` | 只读、共享引用 |
| 默认材质（未被外部覆盖的键） | 生成器 | `generator.dispose()` | 读取 uniform；**修改会影响所有共享该材质的网格** |
| 外部传入的材质 | 调用方 | 调用方 | — |
| 3 张幕墙纹理 | 生成器 | `generator.dispose()` | 只读 |
| 幕墙 InstancedMesh 的实例缓冲 | 生成器 | `mesh.dispose()`（在 generator.dispose 中执行） | 只读 |
| 场景、灯光、天空、场地、PMREM | App | `App.dispose()` | — |
| Stage 3 新增资源（PROPOSED） | matrix-shader 模块 | 模块自身的 `dispose()` | — |

---

## 6. Stage 1 → Stage 2 接口差异速查

| 项 | Stage 1 | Stage 2 | 兼容性 |
|---|---|---|---|
| constructor options | params, seed, radialSegments, materials | 增加 facade、facadeDetail | 向后兼容 |
| 外部材质语义 | 提供后生成器不补全、不释放；缺失键会导致运行时崩溃 | 合并补全，只释放补全的部分 | 行为变化 |
| `getStats()` | id/height/bodyTopY/floors/setbacks/tiers/triangles/vertices | generated/meshes/…/facade | **不兼容** |
| `getFloorLevels()` | 有 | **无** | **回归** |
| `sampleSurface()` | 可用 | **DEFECT** | **回归** |
| 塔身 UV v | `y / totalHeight` | `y / floorHeight` | 语义变化 |
| 塔身顶点 | 每个 tier 内共享环顶点 | 每个环带独立顶点 | 拓扑变化 |
| 塔冠墙面材质组 | GLASS | MECHANICAL | 变化 |
| 尖塔、裙楼参数来源 | `BURJ_PARAMS.spire/podium` | 内部 `*_ESTIMATE` | 外形变化 |
| 入口 | 拱廊 + InstancedMesh 立柱 | 盒形雨棚 + Mesh 立柱 | 变化 |
| 幕墙接口 | 无 | getFacadeMeshes/sampleFacade/setFacadeVisible/getFacadeInfo | 新增 |
| 导出 | BurjKhalifaGenerator, BUILDING_GENERATORS, SURFACE_GROUP, YPlanProfile | 增加 FACADE_STYLE, FACADE_DEFAULTS | 新增 |