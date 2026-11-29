# World Engine 架构设计（Stage 6，PROPOSED）

> 状态：**PROPOSED**。本轮不实现；本文描述目标架构与迁移边界。
> 日期：2026-11-29
> 依据：`ENGINE_REUSABILITY_AUDIT.md`、`BUILDING_API_PROPOSAL.md`、当前 `src/` 源码。

## 1. 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 入口层  index-stage5.html（保留）   index-world.html（新增）   │
├──────────────────────────────────────────────────────────────┤
│ 世界壳层  WorldShell（由 AppShell 演化）                      │
│   renderer / scene / 环境 / 相机 / 场地 / 循环 / resize / 释放 │
├──────────────────────────────────────────────────────────────┤
│ 世界控制  WorldModeController / WorldShowController           │
│   四模式（全局+每栋参与） / 独立演出 / 全局演出 / 阴影引用计数  │
├──────────────────────────────────────────────────────────────┤
│ 实例层    BuildingInstance（root/摆放/LOD/能力/资源集合）      │
├──────────────────────────────────────────────────────────────┤
│ 建筑层    BuildingAdapter（现有 Burj Generator 由薄包装接入） │
├──────────────────────────────────────────────────────────────┤
│ 效果层    Matrix / Dissolve / Particles / Night / Geometry    │
│   （工厂已存在，每栋一实例；共享 atlas、共享噪声 GLSL）        │
├──────────────────────────────────────────────────────────────┤
│ 基础层    config / createRng / particle-utils / visibility     │
└──────────────────────────────────────────────────────────────┘
```

依赖方向严格单向：入口 → 世界壳 → 世界控制 → 实例 → 建筑层 → 效果层 → 基础层。Adapter 不依赖世界控制；效果层只依赖 Adapter 暴露的公共数据。

## 2. 世界坐标与布局

### 2.1 约定

- **世界原点** = 城市中心地面；Y 向上，单位米（沿用现有坐标约定，`config.js:78-81`）。
- 每栋建筑有 `BuildingInstance.root: THREE.Group`：
  - `root.position = [x, baseY, z]`（世界摆放）
  - `root.rotation.y = heading`
  - `root.scale`：建议恒为 1；若要缩放，所有效果必须按局部坐标计算并随 root 变换。
- Generator/group、Matrix 外移副本、粒子 Points、Night/Geometry 覆盖层**全部作为 root 的子节点**，使 `modelMatrix` 自然包含摆放变换。
- 所有采样与 Shader 计算使用**建筑局部坐标**（`position` 或 `instanceMatrix * position`，即 `modelMatrix` 之前）。世界 XZ 仅用于相机、阴影、雾、跨建筑选择与场地。

### 2.2 为何不用“世界坐标 + uBuildingCenter”

两种方案都能平移建筑，但推荐局部坐标：

| 方案 | 优点 | 风险 |
|---|---|---|
| 局部坐标（推荐） | 字符列/溶解/粒子天然随建筑旋转缩放；无需每处传 center/baseY；与现有 `sampleSurface` 局部契约一致 | 必须修正 `matrix-effect.js:99`、`dissolve-material.js:52/83`、`particle-system.js:261`、`app-shell.js:539`、`mode-controller.js:58-61/145` |
| 世界坐标 + uniform | 改动点少（`uBuildingCenter`, `uBaseY`） | 旋转/缩放建筑仍需额外矩阵；粒子 `radial`、覆盖层包围球、采样坐标都要分别处理；易遗漏 |

建议：局部坐标为主；仅在需要世界雾/世界光照时保留 `vWorldPos` varying。

### 2.3 场地与相机

- `CONFIG.site`（`config.js:68-75`）的迪拜湖泊/广场移到 `SiteAdapter`；世界入口使用通用地面/路网/广场生成。
- `CONFIG.camera`（`:58-65`）的 `[760,210,1150] → [0,330,0]` 改为 `WorldCameraFraming`：由全城 bounds 聚合计算初始位姿；保留用户交互不重置。
- `_buildCameraClearance()`（`app-shell.js:525-553`）改为每栋建筑局部碰撞体（包围圆柱/包围盒列表），世界查询时把相机位置变换到建筑局部空间再判定。

## 3. 模式系统

### 3.1 全局与局部

- `WorldModeController` 持有全局 `mode`（DAY/NIGHT/GEOMETRY/MATRIX）与统一过渡 `transition`（复用 `mode-controller.js:359-401` 的快照/插值/可中断机制）。
- 每栋 `BuildingInstance` 有 `participate: boolean`（是否响应全局模式）与 `modeOverride`（局部模式，用于选中建筑单独演出）。
- 全局环境（曝光、背景、天空、环境反射、雾、阴影）由世界控制器统一管理，不再由单建筑控制器写全局场景状态（`mode-controller.js:365-377` 当前写法需上移）。
- 每栋的 Night/Matrix/Geometry 覆盖层由该实例自己的 `visibility` 与“参与标志”控制；`group.visible = o>1e-3` 的零透明度剔除机制（`mode-controller.js:173,306`）继续保留。

### 3.2 Night 通用化

`mode-controller.js:32-188` 的 Burj 推导逻辑下沉到 `BuildingAdapter.getNightProfile()`：

```
{ windows:{positions,normals,width,height,seed},
  bands:Float32Array,
  wash:{heights,levels,intensities,color},
  lightRig: {color, intensity} }
```

通用 `createNightLights(profile)` 只负责生成 InstancedMesh 窗格、光带 LineSegments、洗墙 Mesh，并随全局模式过渡调透明度；没有 `facade` 能力的建筑返回空 profile，不创建覆盖层。

### 3.3 Geometry 通用化

`mode-controller.js:191-309` 的 Y 形/退台/尖塔推导下沉到 `getWireframe()`（局部坐标 `Float32Array` 线段）。通用模块只做 `LineSegments` + 辉光层 + `depthTest=false` + 透明度；`visibility.setModeVisible(false)` 隐藏实体（`visibility-controller.js:16` 已实现）。

## 4. 粒子与演出

### 4.1 每栋独立

- `createParticleSystem({scene, generator: adapter, renderer, matrix: matrixOfBuilding, visibility: visibilityOfBuilding, options})` 每栋调用一次；factory 无单例状态（`particle-system.js:285`），天然独立。
- 类别/权重/上升高度/包围球来自 Adapter，替换 `particle-system.js:34-36,289,326-332,379`。
- `uHideFacade` / `matrixEffect.setDissolve()` 绑定本栋 matrix（`particle-system.js:536-537,555-556`），不再假设单 effect。
- 稳定 ID 加 building 命名空间（`particle-utils.js:46`），避免跨栋碰撞。

### 4.2 全局演出

`WorldShowController` 两种操作：

| 操作 | 语义 |
|---|---|
| `focusDissolve(buildingId)` | 只对目标建筑执行 `toggle()/reassemble()/cancel()`，其他保持 INTACT |
| `globalDissolve(progress, order)` | 按权重/距离/用户选择排序，给第 i 栋分配 `progress_i = clamp((progress - iΔ) / (1-(N-1)Δ))`，逐栋 `setProgress()`；反向时对称回退 |

- 演出期间锁定全局模式切换（沿用 `main-stage5.js:71` 的按键锁定思路，但提升到世界级）。
- 阴影：任一建筑溶解时关闭全局 `sun.castShadow`；所有建筑结束/cancel 后恢复并 `shadowMap.needsUpdate = true`。用**引用计数**替换 `dissolve-material.js:178-183` 的单实例逻辑。
- 相机保持可交互；粒子与建筑共享 root 变换。

## 5. LOD、剔除、资源共享与预算

| 机制 | 设计 |
|---|---|
| LOD 档位 | 每栋 `getLodLevels()` 给出距离阈值与参数（radialSegments、粒子数、尾迹密度、窗格采样数、线框步长）。距离由世界相机到 `root.position` 计算。切换只改参数/可见性，不重建整栋建筑（除非明确允许 `generate()` 重建并使用缓存）。 |
| 视锥剔除 | 建筑实体保持 Three.js 默认剔除；粒子 Points（`frustumCulled=false`，`:392`）由世界控制器按屏幕投影/距离手动启用或禁用；覆盖层同样按距离隐藏。 |
| 资源分享 | 一个全局 `matrix-atlas`（`matrix-atlas.js` 注入到各 `createMatrixEffect`）；共享 `NOISE_GLSL` 与 `createRng`；共享场地/天空/PMREM；不共享带 per-building uniform 的材质。 |
| 溶解材质 | 每栋 dissolve controller 独立 uniform（工厂内创建，`dissolve-material.js:92-93` 已满足）；按原材质去重（`:105` 已实现）；只为参与演出的建筑克隆。 |
| 全局粒子预算 | 设上限（如 200k）与优先级；`allocateCounts`（`particle-utils.js:69`）先在栋内分配，再由世界级分配器按 `importance/(1+distance)` 缩放 `particleCount`；超预算时低优先级建筑降档或关闭粒子。 |
| 覆盖层预算 | 窗格采样数/洗墙三角形/线框段数由 Adapter 按 LOD 提供；零透明度时 `group.visible=false`（已实现）。 |
| 纹理/几何 | `sampleSurface` 面积表约 40 MB/栋（`API_CONTRACT.md:208`）；按需构建、出租屋级缓存、低档降采样，`dispose()` 时释放。 |
| 阴影 | 全局单张 4096²（桌面档）；世界 bounds 聚合决定焦点/范围；多建筑超出范围时再评估级联阴影（后续阶段）。 |

## 6. 选择与交互

- 射线拾取：`BuildingInstance.getSelectionBounds()` 或 `getBounds()`；选中后高亮（线框/轮廓）由 Geometry 覆盖层局部启用。
- 键盘/UI：世界模式键（1–4）、演出键（P/R/C）、选中建筑切换（Tab/点击）、局部演出（选中 + Enter）。Stage 5 的快捷键集合（`main-stage5.js:64-88`）保留为单建筑模式兼容层。
- 相机：共享 OrbitControls（`app-shell.js:566-582`）；切换建筑/模式不重置视角（Stage 5 已有保证）。

## 7. 生命周期与所有权

释放顺序（每栋，与世界级资源分离）：

1. `WorldShowController` 停止演出并回 INTACT 视觉；
2. 每栋 `particles.dispose()`（含自有 dissolve controller）；
3. 每栋 Night/Geometry 覆盖层 `dispose()`，`visibility` 无资源；
4. 每栋 `matrix.dispose()`（外移副本 + 材质 + 共享 atlas 的引用计数减一，最后一个使用者才 dispose atlas）；
5. 每栋 `adapter.dispose()` / generator.dispose()；
6. 世界级：mode 覆盖层、场地、Sky/PMREM、renderer、controls。

与当前 `main-stage5.js:112-127`、`app-shell.js:692-706` 的顺序一致；任何模块只释放自有资源。

## 8. 不变量（迁移期必须保持）

1. Stage 1–5 入口与冻结基线不变；Stage 5 视觉逐像素/统计等价（27 draw calls / 752,402 三角形 Day）。
2. 所有采样返回局部坐标；所有效果按 root 变换摆放。
3. 每栋至多一个 matrix / particles / visibility / dissolve controller 实例；无跨栋 uniform 共享。
4. 全局阴影由引用计数管理；任何其他模块不得直接写 `sun.castShadow`。
5. 零透明度覆盖层不参与绘制。
6. 资源可重复 `dispose()` 而不二次释放；重复 `generate()` 前先释放旧资源。
7. 所有新接口先由 18 项 Node 测试 + 结构测试覆盖，再由浏览器实测确认。

## 9. 分阶段落地

| 阶段 | 交付 | 验证 |
|---|---|---|
| Stage 7.1 | Adapter + Registry 骨架；`wrapLegacyGenerator`；结构测试 | Generator 零改动；18 项测试通过 |
| Stage 7.2 | 坐标参数化（局部坐标 + bounds）；每栋一实例 | Stage 5 视觉零差异；单建筑世界入口 |
| Stage 7.3 | WorldModeController + 每栋 Night/Geometry 覆盖层 | 四模式与演出与 Stage 5 一致 |
| Stage 7.4 | 世界选择/LOD/预算骨架 | 单建筑仍等价；mock 第二栋验证接口 |
| Stage 8+ | 真实第二栋建筑（上海中心大厦） | 用户验收 |

细节见 `STAGE6_ENGINE_MIGRATION_PLAN.md`。
