# Stage 6B.4 实现报告：ModeController 通用化

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-29
> 授权：仅 Stage 6B.4；未实施 AppShell/WorldShell、多建筑世界调度、LOD 或第二栋真实建筑。
> 本阶段提交：`8381ea9`；历史提交见 `reports/STAGE6B4_TEST_REPORT.md` §6。

## 1. 实施前源码审计（实际行号）

| 文件:行 | Burj 专用假设 | 处置 |
|---|---|---|
| `mode-controller.js:36-38/136-138` | `floor*3.6`、`[17,40,73,109,136,154]` 退台/机电层 | 保留在 Legacy `createNightLights/createWallWash`；通用路径不调用 |
| `:46/225` | `getProfileAt()` Y 形点 | 同上 |
| `:197-318` | tiers、podium/spire 线框 | 同上；通用路径使用 `building.wireframe` 或包围盒降级 |
| `:325-333` | 从 scene 读 sky/sun/renderer/scene 全局状态 | 封装进 legacyEnv adapter；通用路径不访问 |
| `:379` | `generator._facadeGroup` 私有属性 | 仅 Legacy 保留；通用路径使用 `building.get/setFacadeVisible` |
| `:386-399` | 写 renderer exposure / scene.background / environment / sky / sun.shadow | 仅 legacyEnv.apply 执行；通用路径使用注入 environment 或 no-op |
| `app-shell.js:246/255` | 阴影焦点 `(0,414,0)`、extent 828 | 未改（不在本阶段授权范围） |
| `particle-system.js` | 建筑级粒子、共享阈值 | 未改；Stage 6B.3 契约复用 |
| `visibility-controller.js` | mode/debug/show 三标志 | 复用；未改 |

## 2. 新 API（兼容旧调用）

```js
createModeController({
  scene, generator, renderer, matrix,
  visibility = null,
  building = null,          // 提供则进入通用建筑路径
  environment = null,       // 可选 {snapshot(), apply(from,to,t)}
  options = { transitionDuration = 1.2 }
})
```

返回增加：`targetMode`、`showLock`、`generic` getter，`setShowLock(value)`。原有 `mode/transitioning/setMode/update/setShowProgress/dispose` 保持不变。

Stage 5 调用方不传 `building/environment`，继续使用 Legacy 路径，四模式视觉与统计不变。

## 3. 环境状态与建筑状态分离

- **Legacy**：`legacyEnv` 封装原有全局写入（曝光、背景、环境、天空、阴影），行为与 Stage 5 完全一致。
- **通用建筑**：不访问 renderer/scene 全局环境；若注入 `environment` 只调用其接口，否则 no-op。实测注入 spy 收到请求但全局曝光/背景未变。
- 建筑级：材质可见性（通过能力接口）、幕墙可见性、Night/Geometry 覆盖层、Matrix、showProgress、模式过渡、root 可见性（通过三标志 visibility controller）。

## 4. Night 通用化

`createGenericNightLights(building)` 只消费 `building.nightProfile`（或 adapter 的 `getNightProfile()`）：

- `windows`：位置/法线/尺寸/seed → InstancedMesh 窗格；
- `bands`：可选水平光带；
- `wash`：可选洗墙几何。

无能力时返回空覆盖层，不生成 Burj 风格灯光。Burj 原 `createNightLights/createWallWash` 原样保留在 Legacy 路径。

## 5. Geometry 通用化

`createGenericGeometryLines(building)`：优先使用 `building.wireframe`/`getWireframe()`；否则对 `building.surfaces` 计算包围盒边线（12 边/网格，InstancedMesh 最多 24 实例），不依赖楼层/退台/尖塔。支持 nested Group / InstancedMesh 的相对矩阵变换。

## 6. 模式状态机与可见性

- 四模式、独立 `current/transition/transitionDuration/showLock`。
- 快速连续切换从当前插值状态反向；重复请求同一模式返回 false；演出锁定时拒绝切换，解锁后可恢复。
- 演出锁按实例独立：A 锁定后 B 仍可切换。
- 覆盖层透明度与 `showProgress` 两层控制，opacity=0 时 group.visible=false，不产生无效提交。
- 三标志复用 `visibility-controller`；模式只写 modeVisible，debug/show 独立。
- `dispose()` 幂等；通用路径释放模式标志但保留 debug/show；无 controller 时恢复进入时 root 可见性；不触及全局环境。

## 7. 实测摘要

- Legacy Stage 5 Day/Night/Geometry/Matrix：calls 27/31/7/24，triangles 752,402/871,670/1,182/287,382，与 Stage 6A 基线一致；四模式固定条件截图建筑区域像素差：Day 0、Night 1.0845/255、Geometry 0、Matrix 0。
- 双实例：A=NIGHT、B=MATRIX/GEOMETRY 独立；A 演出锁定不影响 B；A dispose 后 B 模式/覆盖层不变，scene children 4→3；environment spy 收到请求但全局曝光/背景未变。
- 20 次四模式循环：geometries 16→16、textures 6→6、programs 11→11；过渡中 dispose、初始化失败降级均通过，无 console 错误。
- 58/58 Node 测试通过；Stage 2/3/4/5 入口回归零错误；Stage 1 KNOWN_FAIL；Generator 与冻结基线未变。

## 8. 已知限制 / 技术债

- Night/Geometry 粒子演出继续沿用 Stage 4/5 降级行为，未实现建筑专用演出视觉。
- World Environment Controller 未实现；注入接口只做最小传递。
- AppShell/WorldShell、LOD、多建筑调度、第二栋真实建筑不在本阶段范围。
- 浮点 hash wrap、Vertex/Fragment GLSL 分歧、跨 GPU/浏览器确定性、GPU timer 性能测试仍为技术债/NOT_RUN。

## 9. 结论

Stage 6B.4 达成：建筑级 ModeController 支持通用建筑、多实例隔离、明确环境所有权、能力降级与幂等生命周期；Legacy Stage 5 四模式视觉不变。等待人工验收，不进入 Stage 6B.5。

## 10. 前置补充验证（6B.4 审查要求）

- 新增可重复脚本 `tests/stage6b4-mode-contract.html`，覆盖模式隔离、快速切换、过渡中断、重复模式请求、演出锁、环境所有权、能力缺失与 Registry 重复注册保护；结果 `window.__modeContractResult`。
- 真实 Particle System 与 ModeController 联动：`src/main-stage5.js` 每帧调用 `setShowLock(particles.state !== 'INTACT')`；专项脚本用真实粒子 + 双实例验证 A 解构时锁 A、B 可切模式，Cancel 后 A 解锁并可再次切模式，销毁 A 后 B 保持运行。
- 能力语义明确：`nightProfile` 缺失/畸形 → 空 Night 覆盖层；`wireframe` 缺失 → generic edges（本阶段未重写算法）；`wireframe` 提供 → custom；无覆盖层 → None。
- environment 接口只负责请求/委托，没有全局写入所有权；实测全局 exposure 不变。
- Night 固定条件截图重新生成；建筑区域差 1.0845/255、HUD 区域差 0.6388/255，来自 JPEG 编码与 HUD 文本，不是视觉回归。截图工具返回 JPEG，真正无损 PNG **NOT_RUN**。
- **真实 Burj 尚未通过 Generic ModeController 完整四模式验证**；当前仅 Legacy Burj 回归通过。Burj 专用 Night/Geometry 能力接入通用控制器留到 Stage 6C，不得把 Legacy 通过描述为 Generic Burj 集成完成。
