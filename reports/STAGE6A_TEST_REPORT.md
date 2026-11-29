# Stage 6A 测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。

## 1. 步骤 0：静态与基线锁

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs`（实施前） | 原有 24/24 通过 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 个入口均为 three@0.160.0 | PASS |
| `git status` | 干净 | PASS |
| `stage2-baseline` | `bfdb2d3`，未移动 | PASS |
| `stage5-accepted` | `794d2fb`，未移动 | PASS |
| Generator SHA-256 | `3447DDD4…BC59DACF28E3E6DE932F6C4A` | PASS |
| Generator / config / 视觉模块相对 `stage5-accepted` diff | 空 | PASS |
| `test/stage6a-baseline.test.mjs` | 7/7（标签、哈希、零改动、基线统计、条件、截图、演出状态） | PASS |
| 全部 Node 测试 | 31/31（原有 24 + 新增 7） | PASS |

## 2. 步骤 0：浏览器可复现条件

| 项 | 值 |
|---|---|
| 浏览器 | OpenCode 内置 Chromium（headless） |
| Three.js | 0.160.0（HTML importmap） |
| 视口 / DPR | 800×696 / 1 |
| 相机 | `(760,210,1150)` → `(0,330,0)`，fov 40 |
| 种子 / 质量 / 粒子数 | 20100104 / mid / 60000 |
| 固定 uniform | matrix.uTime=0, particles.uTime=0, particles.uFloatTime=0 |
| 主循环 | 停止，逐状态手动 render + HUD 更新 |

## 3. 步骤 0：渲染统计

| 状态 | 模式 | calls | triangles | points | HUD 模式 |
|---|---|---:|---:|---:|---|
| 01-day | DAY | 27 | 752,402 | 0 | STAGE 5 · DAY |
| 02-night | NIGHT | 31 | 871,670 | 0 | STAGE 5 · NIGHT |
| 03-geometry | GEOMETRY | 7 | 1,182 | 0 | STAGE 5 · GEOMETRY |
| 04-matrix | MATRIX | 24 | 287,382 | 0 | STAGE 5 · MATRIX |
| 05-dissolve-50 | DAY / DISINTEGRATING | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 06-particles | DAY / PARTICLES | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 07-mid-reverse | DAY / REASSEMBLING | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 08-cancel | DAY / INTACT | 28 | 752,402 | 60,000 | STAGE 5 · DAY |

Day 实测 **27 calls / 752,402 triangles**，与 `STAGE6_ENGINE_MIGRATION_PLAN.md` 计划一致；未修改渲染实现以匹配数字。非 Day 模式的三角形数与运行循环下的历史统计口径不同（例如 GEOMETRY 隐藏实体后线框不计三角形），本表以固定条件实测为准。

## 4. 步骤 0：行为记录

| 行为 | 实测 |
|---|---|
| 四模式切换 | 模式、曝光、覆盖层可见性与 HUD 文本一致 |
| 解构到 50% | `state=DISINTEGRATING`、`progress=0.5`、粒子 60,000、`uCategoryFilter=-1` |
| 完全粒子态 | `state=PARTICLES`、`progress=1` |
| 中途反向 | `reassemble()` 后 `state=REASSEMBLING`、`progress≈0.5` |
| 取消 | `cancel()` 后 `state=INTACT`、`progress=0` |

## 5. 截图

`screenshots/stage6a-01-day.jpg` … `stage6a-08-cancel.jpg`，共 8 张，均由上述固定条件下实际渲染生成，供后续阶段做同条件对比。

## 6. 步骤 1 测试（实施后补充）

待 Adapter / Registry 实现后填写：有幕墙 / 无幕墙 / 无楼层数据 / 多实例 / 平移旋转 / 缺失能力 / 重复 dispose / 资源共享与独立状态。

## 7. NOT_RUN

Firefox / Safari、真实移动设备与触摸、60 FPS 目标、Playwright 自动化、真实第二栋建筑、Shader 坐标迁移效果——均不在本阶段授权范围或未具备环境。
