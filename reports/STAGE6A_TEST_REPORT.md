# Stage 6A 测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。

## 1. 步骤 0：静态基线与锁

| 检查 | 实测 | 结果 |
|---|---|---|
| 实施前 `node --test test/*.test.mjs` | 24/24 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 个入口均 three@0.160.0 | PASS |
| `git status` | 干净 | PASS |
| `stage2-baseline` | `bfdb2d3`，未移动 | PASS |
| `stage5-accepted` | `794d2fb`，未移动 | PASS |
| Generator SHA-256 | `3447DDD4…BC59DACF28E3E6DE932F6C4A` | PASS |
| Generator / config / 视觉模块相对 `stage5-accepted` diff | 空 | PASS |
| `test/stage6a-baseline.test.mjs` | 7/7 | PASS |
| 全部 Node 测试（步骤 0 后） | 31/31 | PASS |

## 2. 步骤 0：浏览器可复现条件与统计

条件：OpenCode 内置 Chromium（headless）、Three 0.160.0、800×696 / DPR 1、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、quality mid、粒子 60000、`uTime/uFloatTime=0`、主循环停止后手动 render + HUD 更新。

| 状态 | calls | triangles | points | HUD 模式 |
|---|---:|---:|---:|---|
| DAY | 27 | 752,402 | 0 | STAGE 5 · DAY |
| NIGHT | 31 | 871,670 | 0 | STAGE 5 · NIGHT |
| GEOMETRY | 7 | 1,182 | 0 | STAGE 5 · GEOMETRY |
| MATRIX | 24 | 287,382 | 0 | STAGE 5 · MATRIX |
| 解构 50% | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 完全粒子态 | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 中途反向 50% | 28 | 752,402 | 60,000 | STAGE 5 · DAY |
| 取消 | 28 | 752,402 | 60,000 | STAGE 5 · DAY |

Day 实测与计划一致（27 / 752,402）；非 Day 数字以本固定条件为准，与运行循环采样口径不同。截图：`screenshots/stage6a-01..08.jpg`。

## 3. 步骤 0：行为记录

| 行为 | 实测 |
|---|---|
| 四模式切换 | 模式、曝光、覆盖层与 HUD 文本一致 |
| 解构 50% | `DISINTEGRATING`、`progress=0.5`、`uCategoryFilter=-1` |
| 完全粒子态 | `PARTICLES`、`progress=1` |
| 中途反向 | `REASSEMBLING`、`progress≈0.5` |
| 取消 | `INTACT`、`progress=0` |

## 4. 步骤 1：Node 契约测试

`test/stage6a-world-contract.test.mjs`：**9/9 通过**。

| 覆盖项 | 结果 |
|---|---|
| Building Local ↔ World 往返（平移 + Y 旋转） | PASS |
| 法线旋转、instanceMatrix 点/逆转置法线（含非均匀实例矩阵） | PASS |
| 拒绝非均匀缩放与非有限位置 | PASS |
| 有幕墙/有楼层数据：能力与方法暴露 | PASS |
| 无幕墙/无楼层数据：能力 false、可选方法不存在、契约不抛错 | PASS |
| 重复 generate 与重复 dispose 幂等 | PASS |
| 类型注册、查询、重复注册保护、契约校验 | PASS |
| 同类型多实例、不同摆放/旋转、共享类型工厂、独立状态与 dispose | PASS |
| 声明能力但缺方法时拒绝创建 | PASS |

全部 Node 测试（步骤 1 后）：**40/40 通过**（24 原有 + 7 步骤 0 + 9 步骤 1）。
`node --check src/world/*.js` 与 `git diff --check` 均通过。

## 5. 步骤 1：真实 Generator 浏览器验证

通过 `import('/src/world/legacy-adapter.js')` 与 `import('/src/world/building-registry.js')` 在 `index-stage5.html` 页面验证（未调用真实生成器的 `dispose`，避免影响页面）：

| 检查 | 实测 |
|---|---|
| `typeId` / `displayName` | `burj-khalifa` / `Burj Khalifa · 哈利法塔` |
| capabilities | `surfaces:true, facade:true, structure:true`，其余 false/null |
| `getHeight()` | 828 |
| `getStats().triangles` | 751,208 |
| `getSurfaces()` | `tower, spire, podium` |
| `sampleSurface(3,123)` | count=3，positions 全部有限 |
| `getBounds()` | `min=[-80,0,-80]`, `max=[80,828,80]` |
| 坐标往返 | `[10,20,0]` → world → local 误差 <1e-14 |
| Registry | 注册/查询成功，`instanceId=burj#test`，实例 Adapter 独立 |
| console error / warning | 0 |

## 6. 已确认缺陷

本阶段未发现新运行缺陷。限制：`night/wireframe` 能力未提供；非均匀缩放不支持；Shader 坐标迁移不在本阶段。

## 7. NOT_RUN

- Firefox / Safari / 真机触摸 / Playwright 自动化 / 60 FPS 目标：环境或授权不具备。
- 第二栋真实建筑、Shader 坐标效果、全局演出、LOD/预算：步骤 2–6 未批准。
- 坐标测试只验证本阶段提供的纯函数接口，**未把 Matrix/Dissolve/Particle Shader 标记为通过**。
