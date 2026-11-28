# Stage 2 基线审计与验收报告

> 审计方式：对全部源代码做静态审读，没有执行任何代码，也没有修改任何文件。
> 用户验收范围：通过 `index-stage2-test.html` 在本地浏览器运行，整体可见行为被接受。
> 本报告严格区分“用户已验收的整体行为”与“没有被执行或测试过的内部接口”。

> **2026-11-28 热修复（commit `ebdacc9`）**：D1（`sampleSurface`）已修复并运行时验证；`getFloorLevels()` 已恢复；`getStats()` 补齐 Stage 1 兼容字段；`getTiers()` 拷贝 `ringYs`。修复前的验收版本保存在 git 标签 `stage2-baseline`（commit `bfdb2d3`）。本报告保留修复前的审计结论，并在对应位置标注修复状态。

---

## 1. 结论摘要

| 项目 | 结论 |
|---|---|
| Stage 2 运行入口 | `index-stage2-test.html` → `src/main-stage2-test.js` → `src/burj-generator-stage2-final.js` |
| 整体运行与视觉 | **USER_VERIFIED** |
| 主程序实际使用的生成器接口 | `constructor`、`generate`、`getStats`（triangles/vertices）、`data.totalHeight/measuredHeight/setbacks`、静态 `id/displayName` —— 通过运行间接验证 |
| 其余公共接口 | 部分 **NEEDS_VERIFICATION**（主程序从未调用）；`sampleSurface`、`getFloorLevels`、`getStats`、`getTiers`、`sampleFacade`、`getFacadeInfo`、`dispose`、重复 `generate` 已于 2026-11-28 运行时验证 |
| 已确认缺陷 | `sampleSurface(n>0)` 曾必然抛出 TypeError（**DEFECT**）→ **已修复（2026-11-28）**，`sampleSurface(10)` 返回 10 个有效采样点 |
| 接口回归 | `getFloorLevels()` 曾被删除；`getStats()` 结构变化 → **已修复（2026-11-28）** |
| 组合兼容性 | `main.js` 与 Stage 2 生成器在补齐 `getStats()` 字段后应兼容（静态推导；`index.html` 缺失，未运行）；`main-stage2-test.js` 与两个生成器均兼容 |
| 可以作为 Stage 3 基线 | **可以**：D1 已修复，`sampleSurface` 可用；仍需遵守材质共享约束 |

---

## 2. 验收范围界定

### 2.1 USER_VERIFIED（用户实际运行确认）

1. 页面在本地 HTTP 环境中加载，CDN 中的 three@0.160.0 可以访问；
2. WebGL2 预检通过，`App.init()` 全流程没有抛出致命错误；
3. 建筑（主体、退台、塔冠、尖塔、裙楼、入口、幕墙）生成并完成渲染，视觉效果被接受；
4. 天空、PMREM 环境反射、阴影、场地正常显示；
5. OrbitControls 交互可用；
6. HUD 正常显示（MODE 文案在验收时为 PHASE 1，2026-11-28 已改为实际阶段名）；
7. loader 在首帧后隐藏。

### 2.2 未被验收覆盖的部分（NEEDS_VERIFICATION）

| 项 | 原因 |
|---|---|
| `getSurfaceGeometries / getTiers / getSetbackSchedule / getProfileAt` | `getTiers` 已于 2026-11-28 验证（含 `ringYs` 拷贝）；其余主程序没有调用 |
| `sampleFacade / getFacadeMeshes / setFacadeVisible / getFacadeInfo` | `sampleFacade`、`getFacadeInfo` 已于 2026-11-28 验证；其余主程序没有调用 |
| `generator.dispose()` / `App.dispose()` | `generator.dispose()`（含连续两次调用）已于 2026-11-28 验证；`App.dispose()` 未执行 |
| 重复调用 `generate()` | 2026-11-28 验证通过（几何/纹理/程序数回到相同值） |
| 外部材质注入 | 主程序没有传入 `materials` |
| 移动端（coarse pointer，N=240，facadeDetail=0.75） | 用户没有报告移动端测试 |
| WebGL 上下文丢失 | 没有触发 |
| 性能数值（FPS、显存） | 统计值已于 2026-11-28 记录；帧率未做标准化测量 |
| 实例数量、三角形数量的具体值 | 已于 2026-11-28 记录（见 §4.3） |

### 2.3 DEFECT（静态分析确认，已修复）

| 编号 | 内容 | 推导 |
|---|---|---|
| D1 | `sampleSurface(n>0)` 抛出 TypeError（**已修复 2026-11-28**） | 修复前：`_buildTower` 把环数组写入 `_surfaceCache`，`_getSurfaceCache` 直接返回该数组，解构得到 undefined，访问 `tri[0]` 时抛错。修复后：环缓存改名 `_ringCache`，面积表独占 `_surfaceCache`。详见 API_CONTRACT §2.9 |

---

## 3. 第一阶段与第二阶段兼容性审计

### 3.1 入口组合矩阵

| 入口 | 生成器 | 结果 | 依据 |
|---|---|---|---|
| main.js | burj-generator.js | Stage 1 基线，预期可用 | 本次未重新验证；`index.html` 未提供 |
| main-stage2-test.js | burj-generator-stage2-final.js | **USER_VERIFIED** | 用户验收 |
| main.js | burj-generator-stage2-final.js | **兼容（静态推导，2026-11-28 起）** | Stage 2 `getStats()` 已补齐 `height/setbacks`，`_initHudStatic` 的 `s.height.toFixed(1)` 与 `_constrainCamera` 的高度计算不再得到 undefined；`index.html` 缺失，未实际运行验证 |
| main-stage2-test.js | burj-generator.js | 预期可用（静态推导） | Stage 1 的 `data` 同样包含 `totalHeight / measuredHeight / setbacks`；`getStats().triangles/vertices` 也存在 |

**风险**：两个生成器文件的导出名完全相同。如果有人把 stage2-final 重命名为 `burj-generator.js` 以“替换旧版本”，`main.js` 会立即失效。

### 3.2 `main.js` 与 `main-stage2-test.js` 的差异（逐项核对）

| 位置 | main.js | main-stage2-test.js |
|---|---|---|
| 生成器 import | `./burj-generator.js` | `./burj-generator-stage2-final.js` |
| `_constrainCamera` 高度来源 | `buildingStats.height` | `data.totalHeight ?? data.measuredHeight ?? 828` |
| `_initHudStatic` 高度与退台数 | `s.height`、`s.setbacks` | `data.totalHeight…`、`data.setbacks.length` |
| 文件头注释 | Stage 1 | 依赖行已更新；标题仍写“src/main.js 第一阶段入口” |
| 其他所有代码 | 相同 | 相同 |

### 3.3 HUD 统计字段兼容性

| HUD | Stage 1 来源 | Stage 2 来源 | 状态 |
|---|---|---|---|
| HEIGHT | `getStats().height`（= measuredHeight） | `data.totalHeight`（配置值） | **已修复**（在 stage2 主程序中）；显示值理论上都是 828.0 |
| SETBACKS | `getStats().setbacks` | `data.setbacks.length` | **已修复** |
| MODEL TRIS | `getStats().triangles` | 同字段名，但 Stage 2 的计数包含全部幕墙实例 | 兼容；数值会大幅增加，属于预期变化 |
| MODE | “PHASE 1 · …” | 2026-11-28 起为 “STAGE 2 · …” / “STAGE 3 · …” | **已修复** |

### 3.4 摄像机高度限制

- Stage 1：`maxY = getStats().height + 50 = 878`；
- Stage 2：`maxY = data.totalHeight + 50 = 878`；
- **已修复**（相对于 main.js + Stage 2 的组合）；USER_VERIFIED（运行时没有出现 NaN 相机）。
- 仍存在的局限：只限制 target，不限制相机进入建筑内部（PROPOSED：后续可以考虑碰撞或最小半径约束）。

### 3.5 几何体所有权

| 几何 | 创建 | 持有 | 释放 | 外部暴露 |
|---|---|---|---|---|
| tower / spire / podium | generate | `_geometries` | generator.dispose | `data.surfaces`、`getSurfaceGeometries()` |
| canopyGeo / columnGeo | `_buildEntrances` | `_geometries` | generator.dispose | 无 |
| 4 个幕墙单位几何克隆 | `_createInstancedMesh` | `_geometries` | generator.dispose | `getFacadeMeshes()[k].geometry` |
| 原始单位几何 | `_buildFacade` | 临时 | 克隆后立即 dispose | 无 |
| trim | `_buildFacade` | `_geometries` | generator.dispose | `getFacadeMeshes().trim.geometry` |
| sky / site 几何 | App | `disposables` | App.dispose | 无 |
| envSky / dome | App | 临时 | PMREM 之后立即 dispose | 无 |

结论：所有权清晰，没有发现遗漏释放（静态分析；运行时 NEEDS_VERIFICATION）。

### 3.6 材质所有权

- `_ensureMaterials()` **每次都会创建全部 10 个默认材质和 3 张纹理**，然后释放被外部覆盖的默认材质。纹理无论是否被使用都会保留，直到 dispose。在外部材质覆盖全部幕墙材质时，这会造成轻微浪费，但不会泄漏。
- 生成器只释放 `_ownedMaterialKeys` 中的材质，不会误释放外部材质。
- `_ownsMaterials` 字段只被赋值，从未参与逻辑判断（死字段）。
- **共享材质**：`roof`（tower 与 podium）、`steel`（spire 与入口立柱）、`facadeGlass`（glass 与 podiumGlass）、`facadeMetal`（fins 与 trim）。任何对这些材质的修改（例如 onBeforeCompile 注入）都会同时影响所有使用者。

### 3.7 纹理释放

- 幕墙纹理 3 张：由 `generator.dispose()` 释放 ✔
- 沙地 CanvasTexture：放在 `disposables` 中，由 App 释放 ✔
- PMREM 渲染目标：`envRenderTarget.dispose()` ✔
- 阴影贴图：`sunLight.shadow.map.dispose()` ✔
- 状态：IMPLEMENTED / NEEDS_VERIFICATION（dispose 路径没有执行过）

### 3.8 InstancedMesh 管理

| 项 | 状态 |
|---|---|
| 实例矩阵直接写入 `instanceMatrix.array` 并设置 `needsUpdate` | IMPLEMENTED |
| `instanceColor` 手动赋值 | IMPLEMENTED（r160 会根据 `instanceColor !== null` 启用实例颜色） |
| 包围体：r160 存在 `computeBoundingBox/Sphere`，实际执行计算分支 | IMPLEMENTED；视锥剔除正确性 USER_VERIFIED（没有出现幕墙错误消失） |
| `frustumCulled = false` 兜底分支 | 在 r160 中不会执行 |
| 释放：`mesh.dispose()` 释放实例缓冲；几何通过 `_geometries` 释放 | IMPLEMENTED / NEEDS_VERIFICATION |
| 幕墙实例 `castShadow = false`，阴影由 tower 网格承担 | IMPLEMENTED |
| 翼片非正交矩阵（Y 含内倾，与 Z 不严格正交）下的法线变换存在微小误差 | 视觉影响可以忽略（静态分析） |

### 3.9 缓存生命周期

| 缓存 | 写入 | 清除 | 问题 |
|---|---|---|---|
| `_ringCache` | `_buildTower`（环数组） | dispose | 2026-11-28 由 `_surfaceCache` 改名，避免与面积表冲突；生成后一直驻留，按 N=360 估算约 1–2 MB |
| `_surfaceCache` | `sampleSurface` 首次调用（三角形面积表） | dispose | 按需构建，约 40 MB typed array（751k 三角形） |
| `_facadeSource` | `_buildFacade` | dispose | 直接引用 GPU 缓冲对应的 Float32Array |
| `_facadeSampleCache` | `sampleFacade` 按需写入 | dispose | 键随不同 styles 组合增长，规模很小 |
| `_floorNoise / _podiumRing / _baseWingLengths` | 构建过程 | dispose | 用于构建阶段之间的数据传递 |
| `_facadeRng` | `_buildFacade` | dispose | 构建结束后不再使用 |
| `profile` | generate | **不清除** | 无害；`getProfileAt` 通过 `data` 是否为 null 进行保护 |

### 3.10 循环依赖

没有循环依赖（见 PROJECT_ARCHITECTURE §2.3）。Stage 3 新模块只要不被生成器反向导入，就不会形成循环。

### 3.11 已修复问题与仍需验证问题

**已修复（相对于“main.js + Stage 2 生成器”的组合）**：
1. HUD 高度和退台数不再依赖 `getStats().height/setbacks`（USER_VERIFIED）；
2. 相机高度限制不再产生 NaN（USER_VERIFIED）；
3. Stage 2 生成器恢复了 Stage 1 的 `getSurfaceGeometries / getTiers / getSetbackSchedule / getProfileAt / sampleSurface` 和 `BUILDING_GENERATORS` 注册表（IMPLEMENTED；`sampleSurface` 的缺陷已于 2026-11-28 修复）；
4. InstancedMesh 包围体计算，避免整体被错误剔除（IMPLEMENTED / USER_VERIFIED）；
5. 外部材质部分覆盖时由生成器补全缺失键（IMPLEMENTED / NEEDS_VERIFICATION）。

**2026-11-28 热修复（commit `ebdacc9`）**：
1. D1：`_buildTower` 的环缓存改名 `_ringCache`，`sampleSurface(n>0)` 恢复正常；
2. 恢复 `getFloorLevels()`，返回 `data.floorLevels` 的拷贝；
3. `getStats()` 补齐 `id / height / bodyTopY / floors / setbacks / tiers`；
4. `getTiers()` 拷贝 `ringYs`，调用方不再能污染 `data`。

**仍存在或需要验证**：
1. 尖塔和裙楼忽略 config 字段的问题已于 2026-11-28 修复（见 §4.6）；
2. 文案问题已于 2026-11-28 修正（标题、HUD MODE、onerror 提示、文件头注释），并补充 `index-stage1.html` 入口；
3. `FACADE_DEFAULTS` 嵌套对象已于 2026-11-28 深冻结（见 §4.5）；
4. 移动端**生成器路径**已验证（N=240 / detail 0.75，见 §4.4），但真实移动设备、触控手势与 WebGL 上下文丢失仍未验证；
5. `App.dispose()` 已于 2026-11-28 验证（含连续两次调用，见 §4.4）；
6. `sampleSurface` 首次调用会构建约 40 MB 的面积表，Stage 4 高频采样前应评估。

---

## 4. 基线数据（预期值与待记录值）

### 4.1 预期值（2026-11-28 已核对）

| 项 | 预期 | 校验方式（浏览器控制台） |
|---|---|---|
| `data.totalHeight` | 828 | `__burjApp.generator.data.totalHeight` |
| `data.measuredHeight` | 828（误差 ≤ 0.01，否则会有 console.warn） | 同上 |
| `data.bodyTopY` | ≈ 586.8 | 同上 |
| `data.floorLevels.length` | 164 | 同上 |
| `data.setbacks.length` | 27；每翼 9 次 | 统计 `wing` 字段 |
| `data.setbacks[0].floor / [26].floor` | 20 / 157 | 同上 |
| `data.tiers.length` | 31（body 28、crown 3） | 统计 `kind` 字段 |
| 最后一个 tier 的 `y1` | 630.0 | 同上 |
| `data.radialSegments` | 360（桌面）/ 240（触屏） | 同上 |
| `data.surfaces.map(s => s.name)` | ['tower', 'spire', 'podium'] | 同上 |
| `getStats().instancedMeshes` | 4 | 同上 |
| `getStats().meshes` | 13 | 同上 |
| `getStats().geometries / materials / textures` | 10 / 10 / 3 | 同上 |
| `getStats().drawCalls`（估算值） | 21 | 同上 |
| HUD HEIGHT / SETBACKS | 828.0 m / 27 | 目视 |

### 4.2 必须由用户记录的基线（NEEDS_VERIFICATION）

| 项 | 记录方法 |
|---|---|
| 生成耗时 | 控制台 `[App] … 用时 X ms` |
| MODEL TRIS / vertices | 控制台日志或 HUD |
| `facade.counts`（glass / podiumGlass / louvres / fins / trimTriangles） | `__burjApp.generator.getStats().facade` |
| `totalInstances` | `getFacadeInfo().totalInstances` |
| DRAWN TRIS（初始视角） | HUD |
| FPS（初始视角、贴近塔身、远景） | HUD，每个视角观察 10 s |
| `renderer.info.programs.length` | `__burjApp.renderer.info.programs.length` |
| `renderer.info.memory` | `__burjApp.renderer.info.memory` |
| 设备信息 | GPU、浏览器、分辨率、devicePixelRatio |

建议把这些数据保存为 `STAGE2_METRICS.md`（PROPOSED），作为 Stage 3 的性能对比基线。

### 4.3 2026-11-28 运行时实测值（修复后）

测试环境：Windows + OpenCode 内置 Chromium，本地 HTTP（`python -m http.server`），桌面质量档（`radialSegments = 360`）。统计值由 seed 与 radialSegments 决定，可复现；帧率依赖设备，未做标准化测量。

| 项 | 实测值 |
|---|---|
| `data.totalHeight` / `measuredHeight` | 828 / 828 |
| `data.bodyTopY` | 586.8000000000001 |
| `data.floorLevels.length` | 164 |
| `data.setbacks.length` | 27 |
| `data.tiers.length` | 31（body 28、crown 3） |
| `getStats()` | triangles 751,208；vertices 1,149,369；instances 51,440；drawCalls 21；meshes 13；instancedMeshes 4；geometries 10；materials 10；textures 3 |
| `getStats().facade` | glass 22,510；podiumGlass 444；louvres 2,914；fins 25,572；trimTriangles 163,234 |
| 渲染器（初始视角） | calls 27；triangles 752,402；programs 11 |
| `renderer.info.memory` | geometries 16；textures 6（含 App 资源） |
| `sampleSurface(10)` | count 10，坐标有限，确定性 |
| `sampleFacade(1000)` | count 1000 |
| 重复 `generate()` | 几何/纹理/程序数 16/6/11 → 16/6/11 |
| 连续两次 `dispose()` | 无异常；几何 16→6、纹理 6→3（剩余为 App 所有） |

### 4.4 2026-11-28 补充验证（其余接口与生命周期）

同样在桌面档 N=360 的浏览器实例中执行，结果如下：

| 检查 | 实测结果 |
|---|---|
| `getSurfaceGeometries()` | 长度 3；name = tower / spire / podium；顶点数 139,323 / 3,822 / 2,888；tower 与 podium 含 position/normal/uv/color/aFloor，spire 含 position/uv/normal |
| `getSetbackSchedule()` | 长度 27；floor 20 → 157；单调递增；`lengthAfter` 存在 |
| `getProfileAt(300)` | `{kind:'body', radii.length:360, points.length:720, normals.length:720}` |
| `getProfileAt(0)` | `{kind:'body', tierIndex:0, radii.length:360}` |
| `getProfileAt(700)` | `null`（尖塔区间，符合静态推导） |
| `getFacadeMeshes()` | glass / podiumGlass / louvres / fins / trim 均存在（非 null） |
| `setFacadeVisible()` | 整体开关作用于 `_facadeGroup`；指定 part 时只改对应 Mesh；未知 part 返回 false 且不改变可见性；整体 `true` 不恢复被单独关闭的部件（已写入 API_CONTRACT §2.12） |
| 移动端档生成器（N=240，`facadeDetail=0.75`） | 生成耗时 59 ms；triangles 553,388；vertices 851,389；instances 38,624；`sampleFacade(100)` 与 `sampleSurface(5)` 均正常；`dispose()` 后 `data === null` |
| `App.dispose()` | 首次调用无异常：`disposed=true`、`renderer=null`、`generator=null`、场景 children 0、canvas 从 DOM 移除；连续第二次调用无异常 |
| 观察帧率 | 初始视角连续采样稳定在约 32 FPS（无头 Chromium 1000×700；非跨设备性能承诺） |
| 渲染像素检查 | 手动 `renderer.render` 后从 canvas 采样 100×70 像素：最小亮度 54.7、最大 220.3、66 个颜色桶，确认画面非空白 |

**同批修正的健壮性问题（文案/逻辑，不改变建筑外观）**：

1. `index-stage2-test.html` / `index-stage1.html` 增加 `window.__burjHideBootError()`；当 20 秒看门狗因初始化较慢而误报后，只要初始化最终成功就清除错误面板。此前即使建筑正常渲染，错误面板仍会遮挡画面。
2. `src/main-stage2-test.js:37` / `src/main.js:37` 的 `nextPaint()` 增加 300 ms 兜底定时器：后台标签页或渲染循环被节流时 `requestAnimationFrame` 可能长期不触发，导致 `boot()` 永久卡在 `await nextPaint()` 并在 20 秒后误报超时。兜底不改变前台正常路径。
3. 标题、HUD MODE、onerror 提示和文件头注释中的 `Phase 1 / src/main.js / index.html` 改为实际阶段与文件名；补充 `index-stage1.html` 作为 Stage 1 可运行入口。

### 4.5 2026-11-28 代码卫生修复与实测

| 项 | 修改 | 实测结果 |
|---|---|---|
| `FACADE_DEFAULTS` 深冻结 | `src/burj-generator-stage2-final.js` 新增 `deepFreeze()`，递归冻结根对象与 `finMajor / finMinor / crownFin / podiumFin / parapet` 等全部嵌套子对象 | `Object.isFrozen` 对根与上述子对象全部为 `true`；严格模式下赋值 `F.finMajor.width = 42` 抛出 `TypeError`，非严格模式静默失败且值不变；两个新生成器实例的 `facade.finMajor.width` 均为 0.13、`parapet.height` 均为 1.15，未被污染 |
| 相机防穿模 | `src/main-stage2-test.js` 与 `src/main.js` 新增 `_buildCameraClearance()`（生成后按顶点构建 231 个高度桶的“高度 → 水平安全半径”表，相邻桶取最大值保守扩展）与 `_pushCameraOutOfBuilding()`（每帧在 `_constrainCamera()` 末尾调用；相机低于建筑顶部+10 m 时沿径向推出到安全半径 +6 m） | 默认相机水平半径 1378.44 m 不受影响；把相机放到 (0, 300, 0) 后推出到 49.83 m（等于该高度安全半径 43.83 + 6）；放到 (5, 2, 5) 后推出到 84 m；连续 5 次 `controls.update()` 后保持 84 m，无振荡；相机置于 y=900（建筑顶部上方）时不推出（半径 0），俯视不受限；Stage 1 入口同样生效（推出 49.83 m） |
| favicon 404 | `index-stage2-test.html` 与 `index-stage1.html` 的 `<head>` 增加内联 SVG data URI 图标 | 网络请求列表中无 `favicon.ico`，控制台无相关错误 |

上述修改均不改变建筑几何或 `getStats()`；修复后 Stage 2 统计仍为 751,208 三角形 / 1,149,369 顶点 / 51,440 实例 / 21 drawCalls。Stage 1 入口统计 140,498 三角形，启动正常、无控制台错误。

### 4.6 尖塔 / 裙楼读取 config（保持外观不变）

**修改内容**：
- `src/config.js` 的 `BURJ_PARAMS.spire` / `podium` 字段重构为生成器实际使用的参数集，数值逐项取自原先的文件内估算常量（例如 `baseY: 630`、`tipRadius: 0.12`、`height: 10.5`、`entrance.width: 16`），并注明修改会改变已验收外观；
- `src/burj-generator-stage2-final.js` 删除 `SPIRE_ESTIMATE` / `PODIUM_ESTIMATE` / `ENTRANCE_ESTIMATE` 三个重复常量，改为从 `this.params.spire` / `this.params.podium` / `this.params.podium.entrance` 读取；自定义 `params` 缺少这些字段时回退到 `BURJ_PARAMS`；
- 源码注释中“config.js 未提供对应字段”的过时说明已更正。

**零外观变化证据（修改前后对比）**：

| 项 | 修改前 | 修改后 |
|---|---|---|
| tower 顶点 / bbox | 139,323；max.y 630 | 完全相同 |
| spire 顶点 / bbox | 3,822；y ∈ [630, 828]，max.x 5.4471 | 完全相同 |
| podium 顶点 / bbox | 2,888；y ∈ [0, 10.5] | 完全相同 |
| `getStats()` | 751,208 / 1,149,369 / 51,440 / 21 | 完全相同 |
| 默认视角渲染 | 27 calls / 752,402 triangles | 完全相同 |
| 画面平均亮度（独立页面采样） | 约 186.5 | 约 186.7 |

**config 确实驱动几何的验证**（通过自定义 `params` 临时改值，不改动文件）：

| 改动 | 观测结果 |
|---|---|
| `spire.baseY: 620` | spire 最低点从 630 变为 620 |
| `spire.tipRadius: 2` | 尖端附近最大半径从 0.12 变为 2 |
| `podium.height: 20` | podium 顶面从 10.5 变为 20 |
| `podium.entrance.width: 30` | 雨棚 `BoxGeometry` 宽度从 16 变为 30 |

默认参数下所有观测值仍与冻结基线一致，因此无需重新验收外观。

---

## 5. 统一检查标准（适用于 Stage 3 及之后各阶段）

每个阶段交付时都必须逐项完成以下检查，并在报告中标明每项的状态（PASS / FAIL / NOT_RUN）。**NOT_RUN 不得写成 PASS。**

### 5.1 语法检查

| 检查 | 方法 | 通过标准 |
|---|---|---|
| JS 语法 | `node --check src/<file>.js`（只解析，不解析 import） | 无语法错误 |
| HTML 结构 | 浏览器打开后 DevTools 无解析警告 | 无错误 |
| GLSL 编译 | 浏览器控制台没有 `THREE.WebGLProgram: Shader Error` | 无编译或链接错误 |
| 文件头注释 | 文件名、阶段号与实际一致 | 一致 |

### 5.2 模块导入

| 检查 | 方法 | 通过标准 |
|---|---|---|
| 浏览器动态导入 | 控制台执行 `await import('./src/<module>.js')` | 导出对象包含合同中的全部名称 |
| three 版本 | 所有 three 和 addons 都经由 importmap 指向 0.160.0 | 没有第二个 three 实例（控制台不出现 “Multiple instances of Three.js” 警告） |
| 循环依赖 | 检查 import 图 | 无环 |
| 入口指向 | HTML 中的 `<script type="module">` 路径 | 指向本阶段的入口文件 |

### 5.3 API 检查

在控制台中针对 `__burjApp.generator` 执行，期望结果来自静态推导与 2026-11-28 运行时验证：

| 检查 | 期望 |
|---|---|
| `typeof g.build` | `'undefined'`（NOT_IMPLEMENTED） |
| `typeof g.getFloorLevels` | `'function'`（2026-11-28 恢复） |
| `g.getSurfaceGeometries().length` | 3 |
| `g.getTiers().length` | 31 |
| `g.getSetbackSchedule().length` | 27 |
| `g.getProfileAt(300)` | 对象，`kind === 'body'`，`radii.length === N` |
| `g.getProfileAt(700)` | `null`（尖塔区间） |
| `g.sampleSurface(0).count` | 0 |
| `g.sampleSurface(10)` | `count === 10`，positions 全部有限（2026-11-28 验证；修复前会抛 TypeError） |
| `g.getStats().height / setbacks / tiers` | 828 / 27 / 31（Stage 1 兼容字段，2026-11-28 验证） |
| `g.sampleFacade(1000)` | `count === 1000`，所有 styles ∈ {0,1,2,3} |
| `g.sampleFacade(100, {styles: [1]})` | 所有 floors === −2 |
| `Object.keys(g.getFacadeMeshes())` | 预期为 ['glass', 'podiumGlass', 'louvres', 'fins', 'trim'] |
| `g.setFacadeVisible(false)` / `(true)` | 返回 true，幕墙隐藏后恢复 |
| `g.setFacadeVisible(false, 'nope')` | false |
| `g.getFacadeInfo().totalInstances` | 等于四类实例数之和 |

### 5.4 数据结构检查

- `data` 中每个字段的类型与 API_CONTRACT §4 一致；
- `tiers` 的 `y0/y1` 首尾相接，单调递增；
- `setbacks` 的 floor 严格递增，`lengthAfter` 单调不增，最终等于 11.5；
- `floorLevels[f] === f × 3.6`（Float32 精度内）；
- 所有 `aFacade.w` ∈ {0,1,2,3}，`aFacade.x` 为整数、−1 或 −2；
- 不同 getter 返回的拷贝互相独立（修改 `getTiers()[0].wingLengths` 不影响 `data`）。

### 5.5 建筑生成

- 生成过程没有 `console.warn('[BurjKhalifaGenerator] 高度偏差…')`；
- 相同 seed 两次生成的 `getStats()` 完全一致（确定性）；
- 生成耗时与基线相比没有超过 +20%（若 Stage 3 不修改生成器，应基本不变）。

### 5.6 几何体统计

- `getStats()` 各项与基线一致（Stage 3 不得改变生成器统计，除非明确说明）；
- 新增模块的统计单独报告，不混入 `getStats()`；
- `renderer.info.render.calls / triangles` 的变化量在报告中逐项说明。

### 5.7 资源释放

| 检查 | 方法 | 通过标准 |
|---|---|---|
| 生成器重建 | 控制台：记录 `renderer.info.memory` → `g.dispose()` → `g.generate()` → 加入场景 → 再次记录 | geometries 和 textures 数量回到相同值 |
| 新模块释放 | `module.dispose()` 前后对比 `renderer.info.memory` 和 `programs.length` | 新增资源全部归零；**原有资源数量不减少**（防止误释放生成器资源） |
| 应用整体释放 | 控制台执行 `__burjApp.dispose()` | 无异常；canvas 被移除；再次调用不报错 |
| 重复 dispose | 连续调用两次 | 无异常 |

### 5.8 浏览器实际运行

- 通过本地 HTTP（如 `python -m http.server 8080`）访问；
- 至少测试 Chrome/Edge 最新版；有条件时补充 Firefox、Safari；
- 控制台没有错误；警告逐条记录；
- 窗口缩放、横竖屏切换后渲染正常；
- 运行 5 分钟以上没有明显的帧率下降或内存持续增长（使用 DevTools Performance Monitor 观察）。

### 5.9 视觉验收

| 视角 | 检查内容 |
|---|---|
| 初始视角 (760, 210, 1150) | 整体比例、退台螺旋、幕墙反射 |
| 贴近塔身（距离 25–60 m） | 幕墙单元、翼片、横梁无 Z-fighting；新效果无闪烁 |
| 退台处 | 女儿墙、平台、幕墙在 tier 边界处无悬空或穿插 |
| 塔冠和尖塔 | 百叶、凸缘、尖顶高度 |
| 远景（3000–7000 m） | 无摩尔纹，新效果平滑淡出 |
| 低角度仰视 | 地面不穿帮，相机 y ≥ 2 |

每个视角保存截图，与上一阶段做对比。

### 5.10 性能检查

| 指标 | 标准（PROPOSED，需要在获得基线后调整） |
|---|---|
| FPS（桌面，初始视角） | 不低于基线的 90%，或 ≥ 55 FPS |
| FPS（贴近塔身，全屏覆盖） | 不低于基线的 80% |
| draw calls 增量 | Stage 3 ≤ +6 |
| shader program 增量 | ≤ +4 |
| 首帧时间 | 相比基线 ≤ +500 ms（shader 编译） |
| 显存 | 新增纹理和缓冲 ≤ 16 MB |
| 移动端 | 能够运行，并提供降级或关闭路径 |

---

## 6. 进入 Stage 3 前的建议（PROPOSED，本次未实施）

| 优先级 | 建议 | 状态 / 是否阻塞 Stage 3 |
|---|---|---|
| P1 | Stage 2.1 热修复：环缓存改名（例如 `_ringCache`），修复 `sampleSurface` | **已完成（2026-11-28，commit `ebdacc9`）** |
| P2 | 恢复 `getFloorLevels()` | **已完成（2026-11-28）** |
| P2 | 记录 §4.2 中的性能基线 | 统计值已完成（§4.3）；帧率基线仍建议补测 |
| P3 | 更新 HTML title、HUD MODE、onerror 文案、文件头注释 | 未做，不阻塞 |
| P3 | 让尖塔和裙楼读取 config 字段，或者修正 config 注释 | **已完成（2026-11-28）**：采用保持外观不变的对齐方案，见 §4.6 |
| P3 | `getTiers()` 拷贝 `ringYs`；深冻结 `FACADE_DEFAULTS` | **均已完成（2026-11-28）**；相机防穿模与 favicon 404 也已修复（见 §4.5） |