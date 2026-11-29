# Stage 6A 实现报告：等价性锁与通用建筑契约

> 状态：步骤 0 已实施并独立提交；步骤 1 已获批准，实施中。
> 日期：2026-11-29
> 授权：用户批准原 Stage 6 计划步骤 0 与步骤 1；步骤 2–6 未批准。
> 依据：`STAGE6_ENGINE_MIGRATION_PLAN.md`、`BUILDING_API_PROPOSAL.md` 与实际源码。

## 1. 范围

- 步骤 0：建立可复现的 Stage 5 基线测试条件与自动化锁。
- 步骤 1：新增 Adapter / Registry 骨架（见 §5，完成后补充最终 API）。
- 不做：视觉模块参数化、第二栋真实建筑、WorldShell/全局控制器、LOD/预算实现。

## 2. 步骤 0 新增/修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `test/stage6a-baseline.test.mjs` | 新增 | 锁定 Git 标签、Generator 哈希、已验收模块零改动、基线条件与截图 |
| `reports/stage6a-baseline-conditions.json` | 新增 | 可复现条件与实测统计 |
| `screenshots/stage6a-01..08.jpg` | 新增 | Day/Night/Geometry/Matrix + 解构/粒子/反向/取消截图 |
| `documentation/STAGE6A_REPORT.md` | 新增 | 本报告 |
| `reports/STAGE6A_TEST_REPORT.md` | 新增 | 测试报告 |
| `documentation/STAGE6_ENGINE_MIGRATION_PLAN.md` | 修改 | 纳入批准状态与补充架构约束，保留历史 |
| `documentation/BUILDING_API_PROPOSAL.md` | 修改 | 纳入 §9 补充合同，保留原始设计历史 |

**未修改**：冻结基线、Generator、Stage 1–5 入口与所有现有视觉模块。

## 3. 基线哈希验证

| 项 | 值 |
|---|---|
| `stage2-baseline` | `bfdb2d33a7d07ce0e40be0ac7c21ffe0bbe64ccb`（未移动） |
| `stage5-accepted` | `794d2fb61f108ca55ad3b620e6054bddcd78cbbe`（用户授权已移动到修复后状态） |
| `src/burj-generator-stage2-final.js` SHA-256 | `3447DDD44484F636C0AABCAC87F9BC6DAB6BDBA6BC59DACF28E3E6DE932F6C4A` |
| 相对 `stage5-accepted` 的 Generator / config / 视觉模块 diff | 空 |

## 4. 可复现条件

浏览器：OpenCode 内置 Chromium（headless）；Three.js `0.160.0`；视口 800×696、DPR 1。
相机：`position=(760,210,1150)`、`target=(0,330,0)`、fov 40、near 1.5、far 30000。
种子 `20100104`，质量档 `mid`，粒子数 60000。
固定动画：`matrix.uTime=0`、`particles.uTime=0`、`particles.uFloatTime=0`。
主循环停止；每个状态手动 `renderer.render(scene,camera)` 后立即更新 HUD，避免 HUD 滞后一帧。

## 5. 实测统计

| 状态 | Draw Calls | 三角形 | 粒子点 | 曝光 |
|---|---:|---:|---:|---:|
| DAY | 27 | 752,402 | 0 | 0.55 |
| NIGHT | 31 | 871,670 | 0 | 0.55 |
| GEOMETRY | 7 | 1,182 | 0 | 0.3 |
| MATRIX | 24 | 287,382 | 0 | 0.18 |
| DISINTEGRATING 50% | 28 | 752,402 | 60,000 | 0.55 |
| PARTICLES 100% | 28 | 752,402 | 60,000 | 0.55 |
| REASSEMBLING 50% | 28 | 752,402 | 60,000 | 0.55 |
| Cancel → INTACT | 28 | 752,402 | 60,000 | 0.55 |

计划中的 **27 Draw Calls / 752,402 三角形**与 Day 实测一致；该数字来自当前测试条件，未为匹配文档修改渲染实现。非 Day 模式的数字为上述固定条件下的实测值，与运行中的循环采样口径不同，已在测试报告中注明。

## 6. 已确认缺陷与限制

- 固定条件下 `renderer.info` 在手动 render 后读取，HUD 必须在 render 之后更新才能与画面一致。
- 粒子 Points 在演出状态可见，Draw Calls 比 Day 多 1；这是预期行为。
- 浏览器截图为 PNG→JPG 转存，供人工目视比较，不作为逐像素自动断言。
- Firefox / Safari / 真机 / 60 FPS 目标仍 NOT_RUN。

## 7. 步骤 1 计划（实施后补充最终 API）

新增 `src/world/legacy-adapter.js` 与 `src/world/building-registry.js`，按 `BUILDING_API_PROPOSAL.md` §9 实现坐标、能力、资源与类型/实例合同；用真实 Burj 与 mock 几何验证。
