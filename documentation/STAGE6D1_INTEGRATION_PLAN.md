# Stage 6D.1 集成计划：多建筑实例管理

> 状态：**IMPLEMENTED**（用户已授权实现）。
> 日期：2026-11-30
> 基线：`stage6c-accepted`（单建筑 WorldShell，不可移动）。
> 前置：`STAGE6C_PREREQUISITE_REPORT.md` §7（重组 50% 状态推断修正等）。

## 1. 实施前源码审计（单建筑残留）

| 原位置 | 单建筑假设 | 6D.1 处置 |
|---|---|---|
| `world-shell.js:42-67` | `this.instance/adapter/runtime/root/building/worldBounds/visibility/matrix/particles/modeController` 单值字段 | 删除；改为 `this.buildings: Map<instanceId, record>`，公共视图 getters 回指唯一 record |
| `world-shell.js:73-116` | `createApp()` 直接创建一个 Burj | 改为遍历 `initialBuildings` 调用 `addBuilding()`；默认仍为单 Burj |
| `world-shell.js:118-153` | HUD statsProvider 读单 adapter | 读 `getStats()` 聚合；HUD 支持空世界与多建筑计数 |
| `world-shell.js:162-174` | 仅注册 Burj 类型 | 增加 `mock-cube`、`mock-truss` 类型（开放桁架） |
| `world-shell.js:199-218` | 单个阴影控制器/环境 | 保留全局唯一环境适配器；阴影 token 改为 Set 引用计数，多 Dissolve 各自持有 |
| `world-shell.js:220-234` | 单套覆盖层/粒子/模式控制器 | 抽为 `_attachEffects(record)`，每实例独立创建；`_detachEffects()` 逆序释放 |
| `world-shell.js:241-254` | 单实例 `_update` | 遍历 buildings Map；无每建筑 RAF/回调 |
| `world-shell.js:256-299` | 全局调试对象指向单实例 | `__burjWorld`、`__burjBuildings`，`__burjParticles/__burjModes` 指向 active 建筑 |
| `app-shell.js:330-385` | 阴影范围在 init 时固定 | 新增 `setShadowBounds()` / `refreshCameraClearance()`；建筑增删/移动后由 WorldShell 调用 |
| `matrix-effect.js:301-317` | surface 无 matrixWorld 时传 null 给 offsetGeometry | 传 root.matrixWorld 作为 meshMatrix 回退；修复已摆放建筑的 Matrix 覆盖层被移到世界原点 |
| `mode-controller.js:522+` | 环境 apply 只识别 `sky`/`shadow` | 同时识别 snapshot 的 `skyVisible`/`sunShadow`；显式回到 DAY 不再把 sky 写成 undefined |

未复制 WorldShell 或 AppShell；没有多套 placement/height/Bounds/stats 状态。

## 2. 多实例公共 API

| 方法 | 语义 |
|---|---|
| `addBuilding(typeId, options)` | 创建实例；`instanceId` 必填且唯一；失败回滚 Registry 记录与 Generator |
| `removeBuilding(instanceId)` | 逆序释放独占资源、移除 root；不影响其他实例 |
| `getBuilding(instanceId)` / `hasBuilding()` / `listBuildings()` | 只读公共视图（getters 回指唯一 record） |
| `setBuildingPlacement(instanceId, placement)` | 平移 + 绕 Y 旋转；拒绝缩放；只重算 World Bounds |
| `getWorldBounds()` / `getStats()` | Scene Aggregate Bounds；聚合/逐建筑统计 |
| `setBuildingMode(id, mode)` | 单建筑模式；**不写全局环境** |
| `toggleShow/reassembleBuilding/cancelBuilding(id)` | 单建筑真实粒子演出 |
| `setWorldEnvironmentMode(mode)` | 显式 World Environment Mode；唯一全局写入路径 |
| `setActiveBuilding(id)` / `refocus()` | 调试聚焦与用户主动重新构图（不自动重置相机） |
| `dispose()` | 幂等；逆序释放所有建筑与全局环境 |

`typeId` 是静态建筑类型（burj-khalifa / mock-cube / mock-truss）；`instanceId` 是世界内唯一实例 ID。同类型可多实例。

## 3. Bounds 与动态变换

- Building Local Bounds 在 `adapter.generate()` 后、root 挂载前读取并缓存到 record；之后 placement 变化只重算 World Bounds，演出期间 Local 缓存不变。
- `transformBuildingBounds()` 对绕 Y 旋转后的 8 角点重算世界 AABB；聚合用 `aggregateBounds()`；空世界返回 null。
- Particle Animation Bounds 由粒子系统独立使用，不写回 Building Local 缓存。
- 建筑增删/移动后：`app.buildingInstances` 更新，`app._updateBounds()`、`setShadowBounds()`、`refreshCameraClearance()` 依次调用；用户相机不重置。
- 单 Burj 继续用精确 clearance；多建筑用世界 AABB 障碍。

## 4. 环境与阴影

- `worldEnvironmentSync: true`（默认单建筑入口）：Stage 6C 行为不变，单建筑 setMode 同步 World Environment Mode。
- `worldEnvironmentSync: false`（多建筑测试入口）：建筑 ModeController 收到 noop environment，不写全局；全局环境只由 `setWorldEnvironmentMode()` 写入。
- 阴影引用计数：`acquire(token)` 首个持有者关闭 `sun.castShadow`；`release(token)` 最后一个释放时恢复环境模式目标；重复 release 无副作用；演出中删除建筑会释放其 token。

## 5. 资源所有权

| 资源 | 责任方 |
|---|---|
| Renderer / Scene / Camera / Controls / 主循环 / 场地 / Sky / PMREM | AppShell（唯一） |
| Registry / 类型定义 / 全局环境适配器 / 阴影引用计数 | WorldShell |
| 每实例 root / Adapter / Frozen Generator / Runtime | Building Record；由 `removeBuilding()` 或 WorldShell 销毁释放 |
| 每实例 Matrix / Dissolve / Particle / ModeController / Visibility / Night-Geometry 覆盖层 | Building Record 逆序释放 |
| 共享不可变资源 | Three.js 内置；未引入跨实例可变 uniform / buffer / Atlas 共享 |

## 6. 测试入口与场景

- `index-world.html`：默认单 Burj，Stage 6C 行为回归。
- `index-world-multi.html`：两个真实 Burj + cube Mock + truss Mock，`worldEnvironmentSync:false`，`autoFit:true`。
- `tests/stage6d1-multi.html`：可重复 API/隔离/生命周期/性能脚本（`window.__multiResult`）。
- `tests/stage6c-world.html`：更新到新 API 的单建筑回归脚本。

## 7. 不做（Stage 6D.2 / 6E）

全局模式传播、参与策略、错峰演出/世界时间线、LOD、粒子预算、建筑选择、第二栋真实地标、第一人称导航。
