# Stage 6C 集成计划：单建筑 WorldShell

> 状态：**IMPLEMENTED**（用户已授权实现）。
> 日期：2026-11-29
> 前置：`STAGE6C_PREREQUISITE_REPORT.md`；相机 target 缺陷已修复并视锥实测。

## 1. 正式模块调用链

```
index-world.html
  → src/main-world.js
    → src/world/world-shell.js (WorldShell.createApp)
      → src/world/building-registry.js (register/create，owned Adapter)
      → src/world/legacy-adapter.js (wrapLegacyGenerator，公共接口)
      → src/burj-generator-stage2-final.js (Frozen Generator，零改动)
      → createBuildingRuntime(adapter)  // Generic Building Runtime
      → AppShell(generic:true, buildings:[building])
      → src/world/burj-visual-provider.js (Night/Geometry 能力)
      → Generic ModeController / Matrix Effect / Dissolve / Particle System
```

Legacy `index-stage5.html → src/main-stage5.js` 完全保留，不调用它来伪装通用路径。

## 2. Burj Visual Provider 契约

`src/world/burj-visual-provider.js` 导出 `createBurjVisualProvider(generator)`：

| 方法 | 返回 | 说明 |
|---|---|---|
| `getNightOverlay()` | `{group,getOpacity,setOpacity,dispose}` | 调用 `createBurjNightOverlay`（原 Stage 5 `createNightLights`），窗格/光带/洗墙完全一致 |
| `getGeometryOverlay()` | 同上 | 调用 `createBurjGeometryOverlay`（原 `createGeometryLines`），楼层环/竖线/裙楼/尖塔完全一致 |

ModeController 通用路径只在 `building.visualProvider` 提供时使用这些工厂；缺少时降级到能力推导覆盖层，不生成 Burj 风格灯光/线框。Burj 专用常量只存在于已验收的 Legacy 视觉工厂中，未写入通用控制器。

## 3. 环境所有权与双模式区分

- `WorldShell._setup()` 通过 `createLegacyEnvironmentAdapter()`（ModeController 导出的唯一全局写入实现）取得与 Stage 5 逐像素一致的曝光/背景/环境贴图/天空/阴影行为。
- `environment.presets` 由 WorldShell 构造并注入 Generic ModeController；控制器只调用 `environment.snapshot()/apply()`，不直接写 `renderer/scene` 全局状态。
- `environment.requestMode(mode)` 单独记录 **World Environment Mode**；`modeController.mode` 是 **Building Mode**。当前单建筑由 `setMode()` 同步切换，未来可独立控制，不做多建筑仲裁。
- 阴影引用计数由 WorldShell 的 `shadowController` 持有；粒子溶解通过 `acquire/release` 请求关闭阴影，结束后恢复世界环境模式的目标值，不直接写 `sun.castShadow`。

## 4. 坐标与 Bounds

- `normalizePlacement` 支持平移与绕 Y 旋转，拒绝缩放；root Group 承载 `generator.group`，所有效果挂在 root 下并使用 Building Local 坐标。
- `transformBuildingBounds()` 对旋转后 8 角点重算世界 AABB；`adapter.getBounds({precise:true})` 为 Building Local Bounds；粒子动画 Bounds 独立派生。
- 相机默认沿用 CONFIG（与 Stage 5 相同）；`clearanceGenerator` 由 Adapter 公共接口派生，保留 Legacy Burj 防穿模精度。
- 阴影 `center/extent` 由世界 Bounds 与太阳仰角计算并限幅 4000 m，默认 Burj 与 Stage 5 一致。

## 5. 生命周期与所有权表

| 资源 | 最终释放责任方 |
|---|---|
| Renderer / Scene / Camera / Controls / Sky / PMREM / 场地 / 环境贴图 | AppShell |
| Registry / 类型定义 | WorldShell |
| Building Instance / Adapter / Generator | WorldShell（`instance.dispose()`） |
| root Group（容器） | WorldShell（随 scene.clear） |
| Matrix / Dissolve（含粒子内）/ Particle / ModeController / Night/Geometry 覆盖层 | WorldShell `_disposeEffects()` 逆序 |
| 共享 Atlas / NOISE_GLSL | 各 Matrix 实例自行持有；无跨建筑共享 |
| 外部注入 Renderer | 调用方（AppShell `ownsRenderer=false`） |

初始化顺序：Registry → Instance → Adapter.generate → root → Runtime/Bounds → AppShell → 环境/可见性 → Matrix → Particle → ModeController。
销毁顺序：ModeController 锁状态 → Particle → ModeController → Matrix → Adapter/Generator → AppShell 全局资源。
失败回滚：`boot()` 捕获 `init()` 异常并调用 `app.dispose()`；Registry 工厂失败时释放 owned Adapter；AppShell 自有 Renderer 显式 forceContextLoss。

## 6. 测试计划

- 保留全部现有 Node 测试（65 项）。
- 新增 WorldShell 契约 Node 测试与浏览器集成脚本：四模式、演出状态机、Bounds/相机、单 Renderer/单循环、20 次循环、初始化失败回滚、幂等 dispose。
- 视觉回归：固定 Three.js r160 / 800×696 / DPR1 / 相机 (760,210,1150)→(0,330,0) / seed 20100104 / quality mid；四模式及演出关键帧与 Stage 5 对照，优先无损 PNG。
- Stage 2/3/4/5 回归；Stage 1 保持 KNOWN_FAIL。

## 7. 不做

不实现 Stage 6D 多建筑调度、Stage 6E LOD/预算、第二栋真实地标、建筑选择系统、第一人称导航；不重开 hash-wrap 精度专项；不修改 Generator 与冻结基线。
