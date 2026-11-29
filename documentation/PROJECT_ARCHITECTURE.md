# Burj Khalifa Matrix — 项目架构文档（Stage 2 基线）

> 文档类型：架构审计文档（只读审计，未修改任何源代码）
> 审计对象：Stage 2（用户已在本地浏览器运行并验收）
> 审计依据：本次提供的 7 个源文件全文
> Three.js 版本：0.160.0（由 importmap 固定）

> **2026-11-28 热修复（commit `ebdacc9`）**：`sampleSurface` 缓存冲突（R1）已修复，`getFloorLevels()` 已恢复，`getStats()` 补齐 Stage 1 兼容字段，`getTiers()` 拷贝 `ringYs`。修复前的验收版本保存在 git 标签 `stage2-baseline`（commit `bfdb2d3`）。下文相关风险条目标注为已修复。
>
> **2026-11-29 后续重构**：Stage 3/4/5 不再复制整套应用壳，改为共享 `src/app-shell.js`（渲染器/场景/光照/场地/相机/HUD/循环/释放），三个入口仅保留阶段 hooks。本文 §2–§8 描述的是 Stage 2 基线与其运行链，仍然有效；多入口复制的问题仅指历史状态，当前源码以实际文件为准。

---

## 0. 状态标记说明

| 标记 | 含义 |
|---|---|
| **IMPLEMENTED** | 源代码中确实存在该实现 |
| **USER_VERIFIED** | 用户已在本地浏览器实际运行并验收（仅限 `index-stage2-test.html` 的可见整体行为） |
| **NEEDS_VERIFICATION** | 代码存在，但没有任何运行时证据表明该路径被执行或其结果正确 |
| **PROPOSED** | 未来建议，源代码中不存在 |
| **DEFECT** | 通过静态分析确认的缺陷（附推导过程） |
| **NOT_IMPLEMENTED** | 被询问的接口或能力在源代码中不存在 |

**USER_VERIFIED 的范围限定**：用户验收说明“页面能启动、建筑能生成、渲染结果被接受”。`main-stage2-test.js` 实际调用的生成器接口只有 `constructor`、`generate()`、`getStats()`、`data` 字段读取，以及在页面真正卸载时才会触发的 `dispose()`。因此，除这些路径外的生成器接口均**不能**被视为已经验证。2026-11-28 热修复时另行在浏览器中验证了 `sampleSurface`、`getFloorLevels`、`getStats`、`getTiers`、`sampleFacade`、`getFacadeInfo`、`dispose` 与重复 `generate`。

---

## 1. 文件清单与角色

| 文件 | 阶段 | 角色 | 状态 |
|---|---|---|---|
| `index-stage2-test.html` | Stage 2 | 页面入口：CSS、HUD DOM、importmap、WebGL2 预检、启动错误捕获、加载 `src/main-stage2-test.js` | IMPLEMENTED / USER_VERIFIED |
| `src/config.js` | 共用 | `THREE_VERSION`、`CONFIG`、`BURJ_PARAMS`、`createRng` | IMPLEMENTED |
| `src/main-stage2-test.js` | Stage 2 | 应用主程序 `App`、启动函数 `boot()` | IMPLEMENTED / USER_VERIFIED |
| `src/burj-generator-stage2-final.js` | Stage 2 | 建筑生成器（主体、裙楼、尖塔、入口、幕墙） | IMPLEMENTED / USER_VERIFIED（仅 generate/getStats 路径；2026-11-28 扩展验证见报告） |
| `src/main.js` | Stage 1 | 第一阶段主程序，导入 `./burj-generator.js` | IMPLEMENTED（本次审计未重新验证） |
| `src/burj-generator.js` | Stage 1 | 第一阶段生成器 | IMPLEMENTED（本次审计未重新验证） |
| `index.html` | Stage 1 | 历史注释中引用的入口，仓库中不存在 | 已由 2026-11-28 新增的 `index-stage1.html` 替代 |

**命名注意事项（2026-11-28 已修复）**：
- `main-stage2-test.js` / `main-stage3.js` 文件头注释已改为实际文件名与阶段；
- `burj-generator-stage2-final.js` 文件头注释已改为实际文件名；
- `index-stage2-test.html` / `index-stage3.html` 的 `<title>`、HUD MODE 与 `onerror` 文案均已改为实际阶段与文件名。

修复前的审计记录保留在 `documentation/STAGE2_BASELINE_REPORT.md`，仅作历史追溯。

---

## 2. 真实模块依赖关系

### 2.1 Stage 2 运行链（USER_VERIFIED）

```
index-stage2-test.html
 ├─ <script type="importmap">
 │    three        → https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js
 │    three/addons/ → https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/
 ├─ 经典脚本（非模块）：
 │    window.__burjShowError / __burjReady / __burjNoWebGL2 / __burjBootTimer
 │    WebGL2 预检、window.error、unhandledrejection、20 秒超时
 └─ <script type="module" src="./src/main-stage2-test.js">
       ├─ 'three'
       ├─ 'three/addons/controls/OrbitControls.js'
       ├─ 'three/addons/objects/Sky.js'
       ├─ './config.js'                       → CONFIG, createRng
       └─ './burj-generator-stage2-final.js'  → BUILDING_GENERATORS
              ├─ 'three'
              └─ './config.js'                → BURJ_PARAMS, createRng
```

### 2.2 Stage 1 运行链（未在本次审计中重新验证）

```
index.html（未提供）
 └─ src/main.js
       ├─ three / OrbitControls / Sky
       ├─ ./config.js
       └─ ./burj-generator.js → BUILDING_GENERATORS
              ├─ three
              └─ ./config.js
```

### 2.3 依赖结论

- **无循环依赖**：`config.js` 不导入任何项目模块；生成器只导入 `three` 和 `config.js`；主程序导入生成器。依赖图为有向无环图。（IMPLEMENTED，静态分析）
- `config.js` 导出的 `THREE_VERSION` 没有任何模块使用。
- 两套生成器文件同时存在于 `src/`，导出名完全相同（`BurjKhalifaGenerator`、`BUILDING_GENERATORS` 等）。哪一个生效**完全取决于入口文件的 import 路径**。
- 运行时依赖外部 CDN（jsdelivr）。离线环境下无法加载，会由 HTML 中的 20 秒超时提示兜底。

---

## 3. HTML 页面入口（`index-stage2-test.html`）

### 3.1 DOM 结构（IMPLEMENTED）

| ID | 用途 | 使用方 |
|---|---|---|
| `viewport` | Canvas 容器 | `boot()` / `App` |
| `hud` | HUD 面板容器 | CSS |
| `hud-mode` | 模式文本（Stage 2 初始 “STAGE 2 · FACADE”；Stage 3 初始 “STAGE 3 · DAY”，按 M 切换为 MATRIX） | `App._initHudStatic` / `App._toggleMatrix` |
| `hud-height` | 高度 | `_initHudStatic` |
| `hud-setbacks` | 退台数 | `_initHudStatic` |
| `hud-model-tris` | 模型三角形数 | `_initHudStatic` |
| `hud-tris` | 实际绘制三角形数 | `_updateHud` |
| `hud-fps` | FPS | `_updateHud` |
| `hud-cam` | 相机坐标 | `_updateHud` |
| `hint` | 操作提示 | 静态 |
| `loader` | 加载遮罩（首帧后添加 `hidden` 类） | `App._frame` |
| `error` / `error-title` / `error-msg` / `error-detail` | 错误面板 | `__burjShowError` |

### 3.2 启动保护（IMPLEMENTED）

1. 创建临时 canvas 并尝试获取 `webgl2` 上下文；失败时显示错误，并设置 `window.__burjNoWebGL2 = true`。
2. 在 `__burjReady` 变为 true 之前，捕获全局 `error` 和 `unhandledrejection` 事件并显示错误面板。
3. 设置 20 秒超时：如果仍未 ready 且不是 WebGL2 缺失，则提示 CDN 不可达或 `file://` 拦截。
4. 模块 `<script>` 的 `onerror` 会调用 `__burjShowError`（但提示文件名有误，见 §1）。

**注意**：预检创建的 `testCanvas` 及其 WebGL2 上下文不会被显式释放，会一直存在到被垃圾回收。这是轻微的资源占用，不影响功能。

---

## 4. 主程序初始化流程（`main-stage2-test.js`）

### 4.1 `boot()` 时序（IMPLEMENTED / USER_VERIFIED）

```
boot()
 ├─ 若 window.__burjNoWebGL2 → 清除超时定时器并返回
 ├─ 获取 #viewport；不存在则 fatal 并返回
 ├─ await nextPaint()        // requestAnimationFrame + setTimeout(0)，确保 loader 先完成绘制
 ├─ app = new App(container)
 ├─ app.init()               // 同步执行，包含完整几何生成
 ├─ window.__burjReady = true; 清除超时定时器
 ├─ window.__burjApp = app   // 调试入口，可在控制台访问 generator
 └─ catch: console.error → app.dispose() → fatal(...)
```

### 4.2 `App.init()` 顺序（IMPLEMENTED）

| 序号 | 方法 | 主要产物 |
|---|---|---|
| 1 | `_initRenderer` | `WebGLRenderer`（antialias、high-performance）、强制 WebGL2、pixelRatio 上限、sRGB 输出、ACES 色调映射、曝光 0.55、PCFSoft 阴影、`shadowMap.autoUpdate = false` |
| 2 | `_initScene` | `Scene`、`FogExp2(0xc4d2df, 0.0001)`、太阳方向（仰角 34°、方位 55°） |
| 3 | `_initCamera` | `PerspectiveCamera(fov 40, near 1.5, far 30000)`，位置 (760, 210, 1150)，看向 (0, 330, 0) |
| 4 | `_initEnvironment` | 可见 `Sky`（scale 24000）；独立 envScene（Sky + 地面半球）→ `PMREMGenerator.fromScene` → `scene.environment` |
| 5 | `_initLights` | `HemisphereLight`；`DirectionalLight`（焦点 (0, 414, 0)，距离 1600，正交阴影范围约 ±483，shadowMap 4096/2048） |
| 6 | `_initSite` | 沙地（CanvasTexture）、广场、环路、湖泊、湖岸，全部放入 `Group('site')` |
| 7 | `_initBuilding` | 从 `BUILDING_GENERATORS[CONFIG.building]` 获取生成器类 → `new Generator({seed, radialSegments})` → `generate()` → `scene.add` → `getStats()` |
| 8 | `_initControls` | OrbitControls，开启阻尼，距离范围 25–7000，极角 0.02–π−0.02 |
| 9 | `_initEvents` | resize、orientationchange、pagehide、webglcontextlost、contextmenu |
| 10 | `_initHudStatic` | MODE / HEIGHT / SETBACKS / MODEL TRIS |
| 11 | — | `shadowMap.needsUpdate = true`（只渲染一次阴影），`clock.start()`，`setAnimationLoop(_frame)` |

### 4.3 渲染器与场景要点

- **阴影只更新一次**：`autoUpdate=false` 加上一次 `needsUpdate=true`，适用于静态场景。**任何后续阶段如果改变几何位置（顶点位移），阴影都不会随之更新。**
- **色调映射**：`ACESFilmicToneMapping`，曝光 0.55。后续阶段的自发光颜色会被这一映射压暗，需要设计足够的亮度余量（见 Stage 3 计划）。
- **雾**：`FogExp2` 密度 0.0001。自定义 `ShaderMaterial` 默认不受雾影响，需要显式接入。
- **环境贴图**：`scene.environment` 为 PMREM 纹理，所有 `MeshStandard/Physical` 材质共用。

### 4.4 摄像机与 OrbitControls

- `_constrainCamera()` 每帧执行（IMPLEMENTED / USER_VERIFIED）：
  - `target.y` 被限制在 `[0, buildingHeight + 50]`。`buildingHeight` 按以下顺序取值：`generator.data.totalHeight` → `generator.data.measuredHeight` → 828。在 Stage 2 中，该值为 `BURJ_PARAMS.totalHeight = 828`，因此上限为 878。
  - `target` 的水平半径被限制在 `groundSize × 0.3 = 4800` 以内。
  - `camera.position.y` 不得低于 2。
- 相机本身没有全局水平范围限制，只依靠 `maxDistance = 7000`。
- **防穿模（2026-11-28 新增）**：`_buildCameraClearance()` 在生成后遍历三块表面几何的顶点，按 3.6 m 高度桶构建“高度 → 最大水平半径”表（231 桶，相邻桶取最大值保守扩展）；`_pushCameraOutOfBuilding()` 每帧在 `_constrainCamera()` 末尾执行，当相机低于 `height + 10` 且水平半径小于该桶安全半径 + 6 m 时，沿径向推出。顶部上方不推出，保留自由俯视。Stage 1 与 Stage 2 两个入口均已实现并验证（见 STAGE2_BASELINE_REPORT §4.5）。
- `minDistance = 25` 仍是相对 target 的距离；防穿模不会改变该约束。

---

## 5. 建筑生成器（`burj-generator-stage2-final.js`）

### 5.1 内部类与模块级对象

| 名称 | 导出 | 作用 |
|---|---|---|
| `MeshAccumulator` | 否 | 收集 position/normal/uv/color/aFloor 和分组索引，`build()` 生成带 groups 的 `BufferGeometry`（Uint32 索引） |
| `InstanceBuffer` | 否 | 收集实例矩阵（列主序 16 个浮点数）、实例颜色（3）、实例属性（4） |
| `YPlanProfile` | **是** | Y 形极坐标截面 |
| `createFacadeTextures` / `makeDataTexture` | 否 | 生成 3 张程序化 DataTexture |
| `createDefaultMaterials` | 否 | 生成 10 种默认材质和 3 张纹理 |
| `createGlassPanelGeometry` / `createFinGeometry` / `createLouvreGeometry` | 否 | 幕墙单位构件 |
| `_A … _tmp, _tint` | 否 | 模块级临时向量（所有实例共享，不可重入，但 JS 单线程同步执行，因此安全） |
| `SPIRE_ESTIMATE` / `PODIUM_ESTIMATE` / `ENTRANCE_ESTIMATE` | 否 | Stage 2 尖塔、裙楼、入口的估算常量 |
| `ringPerimeter`、`addOrientedTriangle`、`addOrientedQuad`、`emitBand` | 否 | 网格辅助函数 |

### 5.2 `generate()` 内部顺序（IMPLEMENTED，存在顺序依赖）

```
generate()
 1. this.dispose()                       // 清理上一次结果
 2. _ensureMaterials()                   // 合并外部材质与默认材质，保存纹理
 3. profile = new YPlanProfile(N, wingAngles, 9)
 4. setbacks = _computeSetbackSchedule()
 5. tiers    = _computeTiers(setbacks)
 6. _buildTower(towerAcc, tiers, rng)    // 写入 this._ringCache（环数组）、_floorNoise、_baseWingLengths
 7. towerGeometry = towerAcc.build()
 8. spireGeometry = _buildSpireGeometry()
 9. podiumGeometry = _buildPodiumGeometry()   // 依赖 _baseWingLengths；写入 _podiumRing
10. tower / spire / podium Mesh
11. entrances = _buildEntrances()        // 依赖 _podiumRing
12. facade = _buildFacade(tiers)         // 依赖 _ringCache 中的环、_floorNoise、_podiumRing
13. group.add(podium, tower, spire, entrances, facade.group)
14. measuredHeight = spireGeometry.boundingBox.max.y；偏差 > 0.01 时警告
15. this.data = {...}
16. return group                         // 不会自动加入场景
```

**隐式顺序合同**：步骤 6 → 9 → 11 → 12 之间通过实例私有字段传递数据。打乱顺序会导致裙楼使用默认翼长，或者入口和裙楼幕墙不生成。

### 5.3 Y 形截面算法（`YPlanProfile`，IMPLEMENTED）

- 角向均匀采样 N 个点（桌面 360，触屏 240；构造函数最小值为 96）。
- 单翼形状为“体育场形”：从中心伸出的矩形加半圆端部。`wingRadius(cosA, sinA, L, w)` 计算射线与翼楼边界的交点距离：
  - 当 `cosA <= 0`（射线背离翼轴）时返回 0；
  - 先判断射线是否与侧墙相交：若 `w·cosA ≤ (L−w)·|sinA|`，返回 `w/|sinA|`；
  - 否则与端部圆相交：`c·cosA + sqrt(w² − c²·sin²A)`，其中 `c = L − w`。
- 平滑并集采用 p-范数：`r(θ) = (rc^p + Σ r_i(θ)^p)^(1/p)`，`p = profileSmoothing = 9`。
- 法线：对相邻采样点做中心差分求切线，再旋转 90° 得到水平外法线 `(tz, −tx)`。
- 翼楼方向：`(planOrientationDeg − i·120°)` → 90°、−30°、−150°（弧度为 π/2、−π/6、−5π/6）。
- 星形性保证：每个截面使用相同的角向采样，上下环顶点一一对应。

### 5.4 收分与退台算法（IMPLEMENTED）

**收分**（`_bodyTaper(y)`）：
- `t = clamp01(y / bodyTopY)^1.15`，`bodyTopY = 163 × 3.6 ≈ 586.8 m`；
- 翼楼半宽：`w = lerp(15.5, 9.5, t)`；核心筒半径：`rc = lerp(14, 10.5, t)`。

**退台时间表**（`_computeSetbackSchedule`）：
- `f_k = round(20 + 137 · (k/26)^0.82)`，k = 0…26；若不严格递增则取 `last + 1`，并且 `f ≤ floorCount − 1 = 162`；
- `wing = order[k mod 3]`，三翼轮流退缩，每翼 9 次；
- 每次退缩量 `dL = (60 − 11.5) / 9 ≈ 5.389 m`，翼长最终收敛到 11.5 m；
- 每条记录字段：`index, floor, y, wing, lengthBefore, lengthAfter`。

**分段**（`_computeTiers`）：
- body tier：在相邻退台楼层之间生成，按静态推导共 28 段（27 次退台加顶段 157→163）；
- crown tier：3 段，高度分别为 16 / 14 / 13.2 m，每段 `n = round(h/3.6) = 4` 个环带，塔冠顶部 y = 586.8 + 43.2 = 630.0 m；
- 合计 31 个 tier（2026-11-28 运行时确认 `data.tiers.length === 31`：body 28、crown 3）；
- body tier 的截面在任意 y 处使用连续的 `_bodyTaper(y)`；crown tier 在 `halfWidth0/1`、`core0/1` 之间线性插值。

### 5.5 塔身几何（`_buildTower`，IMPLEMENTED）

1. **外墙**：每个环带（相邻两环）独立生成 `2(N+1)` 个顶点，相邻环带之间**不共享顶点**。
   - 法线包含收分造成的内倾分量：`ny = recess / h`；
   - UV：`u = i/N`（角向 0–1），`v = y / floorHeight`（以楼层数为单位，约 0–175）；
   - 顶点色：玻璃层为 `0.94 + 0.06·floorNoise`，机电层为 1.0，塔冠为 0.9；
   - 材质组：塔冠 → MECHANICAL；机电楼层 → MECHANICAL；其余 → GLASS；
   - `aFloor`：楼层号；塔冠为 −1。
2. **退台平台**：在相邻 tier 交界处，对半径差不为 0 的每一段生成独立四边形（4 个顶点），法线为 ±Y，UV 为平面投影 `(x·0.1, z·0.1)`，材质组 ROOF，`aFloor = 下层 tier.floor1`（塔冠为 −1）。
3. **顶盖**：中心点加扇形三角化，ROOF 组，`aFloor = −1`。
4. 三角形绕序由 `addOrientedTriangle` 根据顶点 a 的法线自动确定。

**规模推算**（静态推导，NEEDS_VERIFICATION）：环带数 = 163 + 12 = 175，N=360 时外墙为 126,350 个顶点、126,000 个三角形，另加平台（最多 30 个交界 × N 个四边形，实际只在半径变化处生成）和顶盖 N 个三角形。2026-11-28 运行时 `getStats()` 总计数为 751,208 三角形 / 1,149,369 顶点（包含全部幕墙实例）。

### 5.6 尖塔（`_buildSpireGeometry`，IMPLEMENTED）

- **2026-11-28 起读取 `BURJ_PARAMS.spire`**（此前使用文件内 `SPIRE_ESTIMATE`，默认值逐项一致，几何零变化）；
- 底部 y = 塔冠顶 = 630.0 m（而不是配置中的 628 m，因此不存在“嵌入 2 m”）；
- 可用高度 `H = 828 − 630 = 198 m`；
- `r0 = max(1.2, 5.8 × 0.8) = 4.64`（5.8 为最后一段塔冠的 `coreRadius[1]`）；
- 半径函数 `R(t) = max(0.12, r0·(1−t)^0.85)`，尖端长度 0.6 m；
- 在 t = 0.22 / 0.45 / 0.68 处设置凸缘，厚度 0.7 m，外伸量 `max(0.5, 0.45·R)`；
- 64 个轮廓步、48 个径向段的 `LatheGeometry`，轮廓终点为 `(0, 828)`，所以 `measuredHeight` 理论上等于 828。

### 5.7 裙楼与入口（IMPLEMENTED）

- **2026-11-28 起读取 `BURJ_PARAMS.podium` 与 `BURJ_PARAMS.podium.entrance`**（此前使用文件内 `PODIUM_ESTIMATE` / `ENTRANCE_ESTIMATE`，默认值逐项一致，几何零变化）。历史上源码注释称“config.js 未提供对应字段”，但 config 中实际存在；现已把 config 字段对齐为生成器真正使用的参数集并删除重复常量，消除事实性不一致。
- 裙楼：高 10.5 m；外轮廓 = 底层塔身截面半径 + 18 m（径向偏移）。墙面分三段：石材基座 0–1.2 m（组 1 → stone）、玻璃 1.2–9.6 m（组 0 → podiumGlass）、压顶 9.6–10.5 m（组 1）。屋面从外轮廓连接到 y=10.5 处的塔身截面（组 2 → roof）。`aFloor = −2`。
- 入口：每翼 1 个 `BoxGeometry(16, 0.4, 7)` 雨棚加 2 根 `CylinderGeometry(r=0.25, h=5.5)` 立柱，位于裙楼外轮廓的翼向处。共 3 个雨棚、6 根立柱，均为普通 `Mesh`，共享 2 个几何体。
- 与 Stage 1 相比，裙楼从“两级体量”变为“单级”，入口从“拱廊加 InstancedMesh 立柱”变为“盒形雨棚加普通 Mesh 立柱”。外观上存在差异。

### 5.8 玻璃幕墙与 InstancedMesh（`_buildFacade`，IMPLEMENTED / USER_VERIFIED 视觉）

**单元划分**：
- 每个 tier 用底环周长除以 `bayWidth / facadeDetail`（塔身 1.55 m，塔冠 1.2 m）得到单元数 `nb`，最小 24；body tier 的 nb 会取整为 `finMajorEvery = 2` 的倍数；
- 同一 tier 内所有环使用相同的 nb，按折线弧长等分（`_divideRing`），因此竖向构件逐层对齐；**跨 tier 时不对齐**；
- `bulge`：单元弦线与墙面之间的最大外凸量，用于把平板外移，防止陷入曲面。

**构件类型**：

| 构件 | 写入函数 | 单位几何 | 定位 |
|---|---|---|---|
| 塔身玻璃 | `_pushGlass` | PlaneGeometry 1×1，y ∈ [0,1]，法线 +Z | 底边中点 + Z·(0.1 + bulge)；上下各留 `fGap ≈ 0.053` 给横梁 |
| 机电层百叶 | `_pushLouvre` | 7 片倾斜叶片，z ∈ [0,1] 按 louvreDepth 缩放 | 底边中点 + Z·(0.06 + bulge) |
| 塔冠百叶 | `_pushLouvre` | 同上 | 塔冠所有单元 |
| 竖向翼片 | `_pushFin` | 鼻形截面挤出（26 个顶点、14 个三角形） | 每个单元分界点，从 y0 到 y1，内倾 |
| 裙楼玻璃 | `_pushGlass` | 同塔身玻璃 | 每行 ≤ 4 m |
| 横梁 / 女儿墙 | `_emitTransom` / `_emitParapet` | 合并为 1 个 `BufferGeometry` | 楼层线；退台宽度 > 1.2 m 处 |

**实例矩阵**：列为 `X`（宽度向量，含缩放）、`Y`（竖向向量，含收分内倾）、`Z`（法线或深度），第 4 列为原点，列主序写入 `instanceMatrix.array`。玻璃的 Z 列加入了 ±0.0035 的扰动，只影响法线，不改变几何位置。

**InstancedMesh 创建**（`_createInstancedMesh`）：
- 克隆单位几何，挂载实例属性 `aFacade`（vec4）；
- 直接 `set` 实例矩阵数组，手动赋值 `instanceColor`；
- r160 中存在 `computeBoundingBox/Sphere`，因此会计算实例整体包围体，正常参与视锥剔除；
- 原始单位几何在克隆后立即 `dispose()`（这些几何从未上传 GPU，因此安全）；
- 实例数为 0 时返回 null，并从 meshes 中删除对应键。

**`aFacade` 布局**：`x = floor`（塔身为楼层号，塔冠 −1，裙楼 −2），`y = u = b / nb`（tier 内的周向归一化位置），`z = v = y0 / totalHeight`，`w = FACADE_STYLE`。

### 5.9 材质与纹理（IMPLEMENTED）

| 键 | 类型 | name | 使用者 | vertexColors | 贴图 | 备注 |
|---|---|---|---|---|---|---|
| glass | MeshPhysical | burj-glass | tower 组 0 | ✔ | — | 大部分被幕墙玻璃遮挡 |
| mechanical | MeshStandard | burj-mechanical-band | tower 组 1（机电层 + 塔冠） | ✔ | — | |
| roof | MeshStandard | burj-terrace | tower 组 2、podium 组 2 | ✔ | — | **共享** |
| steel | MeshStandard | burj-spire-steel | spire、入口立柱 | ✘ | — | **共享** |
| podiumGlass | MeshPhysical | podium-glass | podium 组 0 | ✔ | — | |
| stone | MeshStandard | podium-stone | podium 组 1 | ✔ | — | |
| canopy | MeshStandard | entrance-canopy | 入口雨棚 | ✘ | — | DoubleSide |
| facadeGlass | MeshPhysical | facade-glass | glass、podiumGlass 两个 InstancedMesh | ✘（使用 instanceColor） | map=panelColor，roughnessMap=panelRoughness | polygonOffset −1/−2，**共享** |
| facadeMetal | MeshStandard | facade-stainless | fins InstancedMesh、trim Mesh | ✘ | roughnessMap=brushed | polygonOffset −1/−2，**共享** |
| facadeLouvre | MeshStandard | facade-louvre | louvres InstancedMesh | ✘ | roughnessMap=brushed | DoubleSide，polygonOffset −1/−2 |

| 纹理 | 尺寸 | 色彩空间 | 包裹 | 用途 |
|---|---|---|---|---|
| panelColor | 64×128 | sRGB | Clamp | 玻璃单元边框/胶缝/玻璃面 |
| panelRoughness | 64×128 | NoColorSpace | Clamp | 粗糙度（读取 G 通道） |
| brushed | 128×32 | NoColorSpace | Repeat | 拉丝不锈钢 |

所有纹理均为 `DataTexture`，开启 mipmap，`anisotropy = 4`（固定值，未读取硬件上限）。

### 5.10 场景层级（静态推导）

```
Scene
 ├─ Sky 'sky'
 ├─ HemisphereLight 'hemi'
 ├─ DirectionalLight 'sun' + target
 ├─ Group 'site' (ground, plaza, ring-road, lake, lake-rim)
 └─ Group 'BurjKhalifa'
     ├─ Mesh 'podium'   [podiumGlass, stone, roof]
     ├─ Mesh 'tower'    [glass, mechanical, roof]
     ├─ Mesh 'spire'    steel
     ├─ Group 'entrances' → 3 × Group 'entrance-i' (canopy Mesh + 2 column Mesh)
     └─ Group 'facade'
         ├─ InstancedMesh 'facade-glass'        facadeGlass   castShadow=false
         ├─ InstancedMesh 'facade-podium-glass' facadeGlass   castShadow=false
         ├─ InstancedMesh 'facade-louvres'      facadeLouvre  castShadow=false
         ├─ InstancedMesh 'facade-fins'         facadeMetal   castShadow=false
         └─ Mesh 'facade-trim'                  facadeMetal   castShadow=true
```

**可见性结论（对 Stage 3 至关重要）**：塔身玻璃墙（tower 组 0）被幕墙玻璃以 0.1 m 加 bulge 的外移量覆盖；楼层间缝隙被横梁覆盖；单元分界被翼片覆盖。因此**从外部看到的玻璃主要是 `facade-glass` InstancedMesh，而不是 `tower` 网格**。塔冠墙面同样被百叶覆盖，但百叶叶片之间有缝隙，墙面可能部分可见。

---

## 6. HUD（IMPLEMENTED / USER_VERIFIED）

| 字段 | 数据源（Stage 2） | 更新时机 |
|---|---|---|
| MODE | Stage 2：`STAGE 2 · ${CONFIG.quality.toUpperCase()}`；Stage 3：`STAGE 3 · DAY/MATRIX` | 初始化一次 + 模式切换 |
| HEIGHT | `data.totalHeight ?? data.measuredHeight ?? 828`，保留 1 位小数 → “828.0 m” | 初始化一次 |
| SETBACKS | `data.setbacks.length` → 27 | 初始化一次 |
| MODEL TRIS | `getStats().triangles`（实例构件按实例数相乘） | 初始化一次 |
| DRAWN TRIS | `renderer.info.render.triangles`（最近一次 render 调用） | 每 0.25 s |
| FPS | 0.5 s 窗口内帧数 / 时间 | 每 0.25 s |
| CAMERA | 相机坐标取整 | 每 0.25 s |

注意：HEIGHT 显示的是配置值 `totalHeight`，不是实测值 `measuredHeight`。两者理论上相等（828）。

---

## 7. 动画循环（IMPLEMENTED / USER_VERIFIED）

```
_frame()
 ├─ if disposed → return
 ├─ delta = min(clock.getDelta(), 1)
 ├─ controls.update()
 ├─ _constrainCamera()
 ├─ renderer.render(scene, camera)
 ├─ FPS 统计（0.5 s 窗口）
 ├─ HUD 更新（每 0.25 s 或首帧）
 └─ 首帧：隐藏 loader
```

- 当前没有任何随时间变化的 uniform 或动画对象，场景完全静态（只有相机移动）。
- `elapsedTime` 未被使用；Stage 3 需要新增时间来源（可以使用 `clock.elapsedTime` 或自行累加 delta）。

---

## 8. 资源释放

### 8.1 `App.dispose()`（IMPLEMENTED / NEEDS_VERIFICATION）

触发条件：`pagehide` 事件且 `!e.persisted`，或 `init()` 抛出异常。用户正常浏览时**不会执行**，因此没有运行时证据。

顺序：移除 window 监听 → 停止动画循环并移除 contextlost 监听 → `controls.dispose()` → `generator.dispose()` → 遍历 `disposables`（sky、site 的几何、材质、纹理）→ `envRenderTarget.dispose()` → 释放阴影贴图 → `scene.environment = null; scene.clear()` → `renderer.dispose()` → 移除 canvas。

遗留：`contextmenu` 的匿名监听无法移除（canvas 被移除后影响可忽略）；`webglcontextrestored` 未处理，上下文丢失后只能刷新页面。

### 8.2 `BurjKhalifaGenerator.dispose()`（IMPLEMENTED / NEEDS_VERIFICATION）

1. 将 `group` 从父节点移除；
2. 对 `_facadeMeshes` 中的每个 InstancedMesh 调用 `mesh.dispose()`（释放实例属性的 GPU 缓冲）；
3. 释放 `_geometries` 中的全部几何（tower、spire、podium、canopyGeo、columnGeo、4 个克隆的单位几何、trim，静态推导共 10 个）；
4. 只释放 `_ownedMaterialKeys` 中的材质；
5. 释放 `_textures`（3 张）；
6. 将 `materials` 恢复为外部材质对象（无外部材质时为 null）；
7. 清空所有缓存字段（`_ringCache`、`_surfaceCache`、`_facadeSource` 等；`profile` 除外，该字段保留）。

`generate()` 开头会调用 `dispose()`，因此重复调用 `generate()` 的设计是安全的（NEEDS_VERIFICATION：主程序从未调用两次）。

---

## 9. 关键架构风险摘要（详见 STAGE2_BASELINE_REPORT.md）

| 编号 | 风险 | 等级 |
|---|---|---|
| R1 | `_surfaceCache` 字段同名冲突导致 Stage 2 的 `sampleSurface(n>0)` 抛出 TypeError | **已修复（2026-11-28）**：环缓存改名 `_ringCache`，运行时验证 `sampleSurface(10)` 正常 |
| R2 | Stage 2 移除了 `getFloorLevels()`，`getStats()` 返回结构不兼容 Stage 1 | **已修复（2026-11-28）**：恢复 `getFloorLevels()`，`getStats()` 补齐兼容字段 |
| R3 | `main.js`（Stage 1）与 Stage 2 生成器组合会在初始化时失败 | **已修复（2026-11-28）**：`getStats()` 补齐 `height/setbacks` 后静态推导可初始化；`index.html` 缺失，新增 `index-stage1.html` 独立入口，未验证该交叉组合 |
| R4 | 材质被多个网格共享，Shader 注入会产生连带影响 | 中（Stage 3 设计约束） |
| R5 | Stage 2 尖塔和裙楼忽略 config 中的对应字段 | **已修复（2026-11-28）**：config.spire / podium / podium.entrance 对齐为生成器实际参数，生成器直接读取；几何与统计零变化（见 STAGE2_BASELINE_REPORT §4.6） |
| R6 | 阴影只渲染一次 | 低（Stage 3 不得依赖动态阴影） |
| R7 | HUD 与标题曾显示 PHASE 1 | **已修复（2026-11-28）**：标题/HUD/onerror/注释改为实际阶段与文件名 |
| R8 | 相机可穿入建筑内部；favicon.ico 404 产生控制台噪音 | **已修复（2026-11-28）**：见 §4.4 防穿模与 STAGE2_BASELINE_REPORT §4.5 |