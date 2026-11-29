# Stage 6B.5 实现报告：AppShell 通用化

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-29
> 授权：Stage 6B.4 前置补充验证 + Stage 6B.5 AppShell 通用化；未实施 Stage 6C WorldShell、多建筑世界调度、LOD 或第二栋真实建筑。
> 本阶段提交：`b0e13eb`；6B.4 补充提交 `b28de4f`。

## 1. 实施前源码审计（实际行号）

| 文件:行 | Burj 专用假设 | 处置 |
|---|---|---|
| `app-shell.js:14/549` | 直接 import `BUILDING_GENERATORS` 并按 `CONFIG.building` 创建 | 保留为 Legacy；通用路径由调用方注入 `buildings` |
| `:246/255` | 阴影焦点 `(0,414,0)`、extent 由 828 推导 | Legacy 保持；通用路径由 Bounds 或 `settings.shadow` 派生并限幅 |
| `:526-581` | 防穿模 `step=3.6`、高度回退 828、`groundSize*0.3` | Legacy 保持；通用路径用 world AABB 障碍 + site bounds |
| `:58-66` config camera 固定 position/target | Legacy 默认；通用可 `autoFit` |
| `:77-85/760-772` HUD 硬编码高度/退台/三角形 | Legacy 保持；通用用 `statsProvider` |
| `:132-155/600-605/683` renderer/事件/dispose | 资源所有权明确化，`externalResources` 不释放 |
| `main-stage2/3/4/5.js` | 均 `new AppShell(container, hooks)` | 第三参数 options 可选，旧调用不变 |

## 2. 公共 API

```js
new AppShell(container, hooks = {}, options = {})
```

新增选项：

- `settings`：render / environment / camera / site / geometry / shadow / seed 的浅合并配置，默认全部来自 `CONFIG`，Legacy 数值不变。
- `generic`、`buildings`：通用模式；`buildings` 为已由调用方创建好的建筑实例（`{root/group, bounds, placement, height, baseY, stats}`），AppShell 不生成几何。
- `statsProvider(app)`：通用 HUD 数据来源；缺失时安全降级。
- `externalResources`：外部注入资源，dispose 时不释放。
- `camera.autoFit` / `camera.framing`：初始化时按有效 Bounds 与视口宽高比适配；不每帧覆盖用户操作。
- `shadow.center/extent/maxExtent`：通用阴影范围；有上限，禁止无限扩大。

新增方法：`refocus()`（用户主动重新聚焦）、`addUpdater(fn)`、`removeUpdater(fn)`、`setPaused(v)`、`_updateBounds()`。

## 3. Bounds 契约

新增纯函数模块 `src/world/bounds.js`，区分 Building Local / Building World / Scene Aggregate / Site / Particle Animation Bounds：

- `transformBuildingBounds()` 对绕 Y 旋转后的 8 个角点重算世界 AABB，不是“局部中心 + 平移”。
- `aggregateBounds()` 支持多个 Bounds、空场景、无效输入。
- `cameraFraming()` 使用视口宽高比与 fov 计算初始位姿，不修改输入。
- `particleAnimationBounds()` 独立表达粒子动画外扩范围。

相机、场地、阴影各自使用对应 Bounds，不混用。通用路径的空场景/无效 Bounds 不静默回退到 828。

## 4. 环境、场地、主循环与生命周期

- 全局资源（Renderer/Scene/Camera/Controls/Sky/PMREM/光/场地）归 AppShell；建筑资源归调用方；`externalResources` 不被释放。
- 单一 Renderer、单一 `setAnimationLoop` 主循环；更新顺序：controls → camera 约束 → hooks.update → updaters → render。
- `dt` 上限：Legacy 1（保持旧行为），Generic 0.05；`paused`/`hidden` 时跳过更新与渲染。
- 新增 `visibilitychange` 监听并在 dispose 移除；dispose 幂等、取消 RAF、移除事件、释放 Controls/PMREM/场地/阴影贴图。
- Context lost 保持现有行为；context restored 仍不完整，记录限制。

## 5. 实测摘要

- 63/63 Node 测试通过（原 58 + 新增 Bounds 5）。
- Legacy Stage 5 四模式：calls 27/31/7/24，triangles 752,402/871,670/1,182/287,382，与基线一致；截图 `screenshots/stage6b5-01..04.jpg`。
- Day/Matrix 解构重组与提交量优化保持：INTACT/Cancel/重组完成 0 points，完全粒子态建筑停止提交。
- 通用 AppShell（`tests/stage6b5-appshell.html`）：双建筑 world AABB 正确（旋转 90° 后包含全角点）、autoFit 相机位姿有效、`refocus()` 可用、statsProvider HUD 生效、pause 时 updater 不执行、外部资源未被 dispose、dispose 后 canvas 0 个；20 次创建销毁后 canvas 0 个。
- 不同 Bounds 与相机适配截图：`screenshots/stage6b5-05-bounds.jpg`。
- Stage 2/3/4/5 入口回归通过；Stage 1 KNOWN_FAIL；Generator SHA-256 与冻结基线未变。

## 6. 已知限制 / 技术债

- 20 次快速创建销毁触发浏览器 “Too many active WebGL contexts” 警告（每个 shell 独立 renderer），这是压力测试方式导致；不扩大到 WorldShell 阶段解决。
- Context restored 未实现；截图工具返回 JPEG，无损 PNG NOT_RUN。
- 浮点 hash wrap、Vertex/Fragment GLSL 分歧、跨 GPU/浏览器确定性、GPU timer 性能：技术债/NOT_RUN。
- 真实 Burj 的 Generic ModeController 四模式集成仍未完成，留待 Stage 6C。

## 7. 结论

Stage 6B.5 达成：AppShell 成为可配置、资源所有权明确、Bounds 与生命周期契约清晰的 Three.js 基础层，Legacy Stage 2/3/4/5 行为不变。等待人工验收，不进入 Stage 6C。
