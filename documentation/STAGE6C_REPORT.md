# Stage 6C 实现报告：单建筑 WorldShell 正式集成

> 状态：已实现并实测，等待人工视觉验收。
> 日期：2026-11-29
> 授权：Stage 6B.5 审查反馈（前置补充 + Stage 6C 单建筑 WorldShell）；未实施 Stage 6D/6E。
> 前置：`STAGE6C_PREREQUISITE_REPORT.md`；实施计划：`STAGE6C_INTEGRATION_PLAN.md`。
> 提交：主体 `17044c5`；前置补充 `0096df3`。

## 1. 实际修改文件

| 文件 | 变更 |
|---|---|
| `index-world.html`（新增） | 新入口，importmap three@0.160.0，加载 `src/main-world.js` |
| `src/main-world.js`（新增） | 仅调用 WorldShell + boot；支持 `px/py/pz/ry` 变换测试参数 |
| `src/world/world-shell.js`（新增） | 实例装配、Bounds、环境/阴影所有权、更新顺序、失败回滚、生命周期 |
| `src/world/building-runtime.js`（新增） | Adapter 公共接口 → Generic Building Runtime（无 THREE 依赖） |
| `src/world/burj-visual-provider.js`（新增） | Burj Night/Geometry 能力提供器，复用已验收覆盖层工厂 |
| `src/mode-controller.js` | 导出 `createLegacyEnvironmentAdapter` 与 Burj 覆盖层工厂；Generic 支持 `visualProvider` 与注入 `environment.presets`；Legacy 数值不变 |
| `src/particle-system.js` | 透传 `options.shadowController` 给 Dissolve（向后兼容） |
| `src/app-shell.js` | `options.clearanceGenerator` 让通用路径复用 Legacy Burj 相机清障精度 |
| `test/stage6c-world.test.mjs`（新增） | Building Runtime 纯函数契约 |
| `tests/stage6c-world.html`（新增） | 浏览器集成契约脚本 |

Generator（`src/burj-generator-stage2-final.js`）、`src/config.js`、冻结基线、Stage 1–5 入口均未改动。

## 2. 实际调用链

```
index-world.html → src/main-world.js → WorldShell.createApp
  → BuildingRegistry.register/create（owned Adapter）
  → wrapLegacyGenerator(Frozen Burj Generator)
  → adapter.generate() → createBuildingRuntime(adapter)
  → AppShell(generic:true, buildings:[building], clearanceGenerator:runtime)
  → Burj Visual Provider + Generic ModeController / Matrix / Dissolve / Particle
```

`index-stage5.html → src/main-stage5.js` 保留且未被调用；无 Legacy 伪装。

## 3. Burj Visual Provider

`createBurjVisualProvider(generator)` 提供 `getNightOverlay()` / `getGeometryOverlay()`，内部调用 `mode-controller.js` 导出的原 Stage 5 工厂 `createBurjNightOverlay` / `createBurjGeometryOverlay`。通用控制器只在 `building.visualProvider` 存在时使用；缺少时按能力降级为 generic overlay / empty overlay。Burj 专用常量未进入通用控制器或 WorldShell。

## 4. 坐标、Bounds 与环境

- root Group 承载 `generator.group`；`placement` 仅支持平移 + 绕 Y 旋转（拒绝缩放）。
- **关键修复**：Building Local Bounds 必须在 built 挂到已摆放 root 之前从 Adapter 读取，否则 `getBounds()` 会把摆放旋转反算进“局部”坐标。已通过平移 1000 m + 旋转 90° 实测：`worldBounds=[949.46,0,-70.77]…[1078,828,70.77]`。
- overlayParent 与粒子 Points 的 matrix 平移均为 `[1000,0,0]`，Matrix overlay 的父节点为 `building-root`，覆盖层随 root 变换。
- 阴影中心/范围由世界 Bounds 与太阳仰角计算，上限 4000 m；默认 Burj 与 Stage 5 一致。阴影引用计数在溶解期间关闭阴影，结束后恢复世界环境模式的 `sunShadow/shadow` 值。
- Global Environment Mode（`environment.mode`）与 Building Mode（`modeController.mode`）分别记录，单建筑由 `setMode()` 同步；Generic ModeController 只通过注入接口委托，不直接写 renderer/scene。

## 5. 生命周期与所有权

释放顺序：`_disposeEffects()` → Particle（含自有 Dissolve）→ ModeController → Matrix → Adapter/Generator → AppShell 全局资源。WorldShell 只释放自有资源；外部注入 Renderer 不被释放；AppShell 自有 Renderer 显式 forceContextLoss。初始化失败由 `boot()` 捕获并调用 `app.dispose()`，实测 canvas 0、adapter 释放。

## 6. 实测摘要

- **67/67 Node 测试通过**；`sync-importmap --check` 6 入口一致；语法与 diff 检查通过。
- Stage 5 vs World 固定条件（r160 / 800×696 / DPR1 / 相机 (760,210,1150)→(0,330,0) / seed 20100104 / mid）：
  - Day 27 calls / 752,402 tris / 0 points；Night 31 / 871,670 / 0；Geometry 7 / 1,182 / 0；Matrix 24 / 287,382 / 0。全部与基线一致。
  - 无损 PNG 建筑区域平均像素差：Day 0.00094、Night 0.00066、Geometry 0、Matrix 0.00006（/255）。HUD 区域差 0。
  - 演出：dissolve50 0、reassemble50 0、cancel 0.00065；完全粒子态 60,000 points 且建筑停止提交；INTACT/Cancel 0 points。
  - 完全粒子态 PNG 有 272 个像素差（均值 0.01494/255），源于两个独立 WebGL 上下文的点精灵光栅化与残余相位差，非几何/统计回归。
- 真实粒子演出锁：`p.toggle()` + `_update()` → `showLock=true` 且 `setMode(GEOMETRY)` 被拒；`cancel()` 后 INTACT / 0 points / 解锁并可切模式。
- 模式中断：过渡中切换被接受，重复请求被拒，最终 MATRIX。
- 40 次模式/演出循环：geometries 23→23→23、textures 7→7→7、programs 35→39→39（首批惰性编译后稳定）；INTACT。
- 幂等 dispose：canvas 0、renderer null、instance.disposed=true；初始化失败回滚 canvas 0；单 Renderer/单 canvas。
- Stage 2/3/4/5 入口零错误；Stage 1 仍为 KNOWN_FAIL；Generator SHA-256 与冻结标签未变。

## 7. 已知限制 / 技术债

- 真实 Burj 的 Generic 四模式现已通过，但仅单建筑；多建筑调度、环境仲裁、LOD、世界粒子预算仍属 Stage 6D/6E，未实施。
- 浏览器截图工具仍只返回 JPEG；本报告对比使用 `canvas.toDataURL('image/png')` 导出的真正无损 PNG。
- Firefox/Safari/真机/Playwright/60 FPS 标准化性能：NOT_RUN。
- hash-wrap 精度、Vertex/Fragment GLSL 分歧、跨 GPU 确定性、GPU timer：技术债/NOT_RUN；6B.3.2 FAIL 记录保留，未合并 A/B/C。
- Context restored 仍不完整：保持现状。
- 完全粒子态 272 像素差（见上）记录为非阻塞差异。

## 8. 结论

Stage 6C 达成：真实 Burj 通过 Generic WorldShell 路径以四模式、完整演出状态机资源稳定地运行，并与 Stage 5 在固定条件下统计一致、视觉近等价。等待人工视觉验收，不进入 Stage 6D。
