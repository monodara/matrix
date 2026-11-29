# Stage 6A 实现报告：等价性锁与通用建筑契约

> 状态：步骤 0 与步骤 1 均已实施、分别独立提交，**等待人工架构审查**。
> 日期：2026-11-29
> 授权：用户批准原 Stage 6 计划步骤 0 与步骤 1；步骤 2–6 未批准。
> 依据：`STAGE6_ENGINE_MIGRATION_PLAN.md`、`BUILDING_API_PROPOSAL.md` 与实际源码。

## 1. 范围

- 步骤 0：建立可复现的 Stage 5 基线测试条件与自动化锁。
- 步骤 1：新增 Adapter / Registry 骨架、坐标转换接口与契约测试。
- 不做：视觉模块参数化、第二栋真实建筑、WorldShell/全局控制器、LOD/预算实现。

## 2. 新增/修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `test/stage6a-baseline.test.mjs` | 新增（步骤 0） | Git 标签、Generator 哈希、已验收模块零改动、基线条件与截图锁 |
| `reports/stage6a-baseline-conditions.json` | 新增（步骤 0） | 可复现条件与实测统计 |
| `screenshots/stage6a-01..08.jpg` | 新增（步骤 0） | 四模式 + 解构/粒子/反向/取消截图 |
| `src/world/legacy-adapter.js` | 新增（步骤 1） | `wrapLegacyGenerator` 与坐标转换纯函数 |
| `src/world/building-registry.js` | 新增（步骤 1） | 类型注册、查询、实例创建、重复注册保护、契约校验 |
| `test/stage6a-world-contract.test.mjs` | 新增（步骤 1） | 9 项 Adapter/Registry/坐标契约测试 |
| `documentation/STAGE6_ENGINE_MIGRATION_PLAN.md` | 修改 | 纳入批准状态与补充架构约束，保留历史 |
| `documentation/BUILDING_API_PROPOSAL.md` | 修改 | 纳入 §9 补充合同，保留原始设计历史 |
| `documentation/STAGE6A_REPORT.md` / `reports/STAGE6A_TEST_REPORT.md` | 新增 | 本报告与测试报告 |

**未修改**：冻结基线、Generator、Stage 1–5 入口、Matrix/Dissolve/Particle/ModeController/AppShell 等现有实现。

## 3. 基线哈希验证

| 项 | 值 |
|---|---|
| `stage2-baseline` | `bfdb2d33a7d07ce0e40be0ac7c21ffe0bbe64ccb`（未移动） |
| `stage5-accepted` | `794d2fb61f108ca55ad3b620e6054bddcd78cbbe`（未移动） |
| Generator SHA-256 | `3447DDD44484F636C0AABCAC87F9BC6DAB6BDBA6BC59DACF28E3E6DE932F6C4A` |
| Generator / config / 视觉模块相对 `stage5-accepted` diff | 空 |

## 4. 可复现条件与实测统计

浏览器：OpenCode 内置 Chromium（headless）；Three.js `0.160.0`；视口 800×696、DPR 1。
相机 `(760,210,1150) → (0,330,0)`，fov 40；seed `20100104`，quality `mid`，粒子 60000。
固定 `matrix.uTime=0`、`particles.uTime=0`、`particles.uFloatTime=0`；主循环停止，逐状态手动 `render` 后更新 HUD。

| 状态 | Draw Calls | 三角形 | 粒子点 |
|---|---:|---:|---:|
| DAY | 27 | 752,402 | 0 |
| NIGHT | 31 | 871,670 | 0 |
| GEOMETRY | 7 | 1,182 | 0 |
| MATRIX | 24 | 287,382 | 0 |
| DISINTEGRATING 50% | 28 | 752,402 | 60,000 |
| PARTICLES 100% | 28 | 752,402 | 60,000 |
| REASSEMBLING 50% | 28 | 752,402 | 60,000 |
| Cancel → INTACT | 28 | 752,402 | 60,000 |

计划中的 **27 Draw Calls / 752,402 三角形**与 Day 实测一致；未为匹配数字修改渲染实现。

## 5. 最终公共 API

### 5.1 `src/world/legacy-adapter.js`

- `wrapLegacyGenerator(generator, meta={})` → 冻结的 BuildingAdapter：
  - 元数据：`typeId`、`displayName`、`tags`、`capabilities`
  - 核心：`generate()`、`getRoot()`、`getStats()`、`getHeight()`、`getBaseY()`、`getBounds()`、`getSurfaces()`、`sampleSurface(count, seed)`、`dispose()`（幂等）
  - 可选（仅在能力为真时存在）：`sampleFacade()`、`getFacadeMeshes()`、`setFacadeVisible()`、`getFacadeInfo()`；`getTiers()`、`getSetbackSchedule()`、`getProfileAt(y)`
  - 能力声明：`surfaces/facade/structure` 按方法探测；`night/wireframe/matrixMapping/lod/selection/spire` 本阶段均为 false/null，不得用 Burj 算法兜底
- 坐标纯函数：`normalizePlacement`、`buildingLocalToWorld`、`worldToBuildingLocal`、`buildingNormalToWorld`、`worldNormalToBuildingLocal`、`instancePointToBuildingLocal`、`instanceNormalToBuildingLocal`

### 5.2 `src/world/building-registry.js`

- `createBuildingRegistry()` → `{ register, get, has, list, create }`
- `assertAdapterContract(adapter)`：校验核心方法与已声明能力对应的可选方法
- `create(typeId, options)` → 冻结实例记录 `{ instanceId, typeId, placement, adapter, disposed, dispose() }`；`dispose()` 幂等

## 6. 坐标转换契约

- Geometry Local：生成器原始几何；`instanceMatrix`（列主序）把它变换到 Building Local。
- Building Local：建筑根部局部坐标；建筑级 Matrix/Dissolve/Particle 效果以此为基础。
- World：`root.matrixWorld` 把 Building Local 变换到世界；世界布局、相机、光照使用 World。
- 首版只支持平移 + 绕 Y 旋转；`normalizePlacement()` 明确拒绝非均匀缩放。
- 法线单独变换：建筑级用 `R_y`，实例级用 `instanceMatrix` 上 3×3 的逆转置；不把平移加进法线。
- **本阶段只验证上述纯函数接口**，不把尚未迁移的 Shader 效果标记为通过。

## 7. 资源所有权与可变性

- Generator 拥有 root、几何、材质、纹理；Adapter 只读引用，`dispose()` 幂等委托，不重复释放。
- Registry 只拥有类型定义与工厂，不拥有实例；World 负责实例摆放与生命周期。
- `getSurfaces()` 返回数组拷贝（几何引用共享且只读）；`getBounds()` 每次返回新数组。
- 采样结果由调用方持有；本阶段未引入 atlas/共享纹理，共享资源合同只定义不实现。

## 8. 建筑类型与实例管理

- `typeId` 来自 Generator 静态 `id`（真实 Burj 为 `burj-khalifa`）；`instanceId` 由 Registry 生成或显式传入，全局唯一。
- 同类型多实例共享工厂与类型定义，但 Adapter 状态、placement、dispose 互相独立。
- 重复 `typeId` 注册与重复 `instanceId` 创建均抛错。

## 9. 已确认缺陷

- 本阶段未发现新的运行缺陷；步骤 0 锁定的 Stage 5 行为保持不变。
- 已知限制（非新缺陷）：`night/wireframe` 能力尚未提供；非均匀缩放不支持；Shader 坐标迁移属于步骤 2，未实施。

## 10. 未运行测试及原因

Firefox / Safari、真机触摸、60 FPS 目标、Playwright 自动化、真实第二栋建筑、Shader 坐标效果——均不在授权范围或环境不具备。

## 11. Stage 6B 风险与前置条件

1. 必须先由用户批准步骤 2；不得提前参数化视觉模块。
2. 扩展坐标契约测试到 Shader：局部 azimuth、溶解阈值、粒子目标与 `matrixWorld`/`instanceMatrix` 一致性。
3. 每栋建筑独立 Matrix 材质与 `uDissolve`；共享 atlas 需要明确所有者。
4. 稳定粒子 ID 必须加 `instanceId` 世界级键，不能把建筑前缀塞进 Float32。
5. 全局阴影禁用改为幂等令牌引用计数；单建筑视觉模块不得写全局环境。
6. LOD 与全局预算只定义字段，待实测后实现；演出期间锁定 LOD/粒子目标。
