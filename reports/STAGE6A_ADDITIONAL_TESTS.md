# Stage 6A.1 补充测试报告

> 日期：2026-11-29
> 原则：未运行标记 NOT_RUN；不伪造数据。

## 1. 自动化测试

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs`（实施前） | 40/40 | PASS |
| `node --test test/*.test.mjs`（6A.1 修正后） | 44/44（原有 40 + 新增 4） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口均 three@0.160.0 | PASS |
| `git diff --check` | 通过 | PASS |
| `node --check src/world/*.js` | 通过 | PASS |

新增 4 项：完整坐标链（含嵌套 Group/Mesh/InstancedMesh）、Bounds 保守/精确来源、借用型所有权、工厂失败后 instanceId 可重用。

## 2. 粒子渲染状态（正常主循环）

环境：`index-stage5.html`，粒子准备完成后，主循环保持运行。

| 状态 | calls | triangles | points | `Points.visible` | progress |
|---|---:|---:|---:|---|---:|
| 初始 DAY | 27 | 752,402 | 0 | false | 0 |
| 完全粒子态 | 28 | 752,402 | 60,000 | true | 1 |
| 重组中途 | 28 | 752,402 | 60,000 | true | 0.432 |
| Cancel 瞬间 | 28 | 752,402 | 60,000 | true | 0.432 |
| Cancel 下一帧 | 28 | 752,402 | 60,000 | true | 0.375 |
| Cancel 完成 | 28 | 752,402 | 60,000 | true | 0 |

结论：画面无粒子残留（shader discard），但粒子 draw call 与 60,000 点仍提交；固定帧测试偏差不是根因。按反馈未修改 Particle System。

## 3. 真实独立 Generator 生命周期

使用 `BUILDING_GENERATORS['burj-khalifa']` 新建独立实例（`radialSegments=60`），未触碰页面 Generator。

| 检查 | 实测 |
|---|---|
| `generate()` 后三角形 | 492,708 |
| `getHeight()` | 828 |
| 默认 bounds | `[-80,0,-80]…[80,828,80]` |
| 精确 bounds | `[-70.667,0,-50.457]…[70.667,828,78.000]` |
| `ownership` | `borrowed` |
| `dispose()` 后 `getStats().generated` | false |
| `dispose()` 后 `getSurfaceGeometries().length` | 0 |
| `dispose()` 后 `sampleSurface(1)` | 抛错 |
| 再次 `generate()` | `generated=true`，三角形 492,708 |
| console error / warning | 0 |

## 4. Stage 1–5 入口回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage1.html | false（错误面板） | — | 3（历史归档缺陷） |
| index-stage2-test.html | true | 751,208 | 0 |
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |

## 5. 固定帧测试与正常循环测试的区别

| 维度 | 固定帧测试（步骤 0） | 正常循环测试（6A.1） |
|---|---|---|
| 主循环 | 停止，手动 render | 真实 rAF 循环 |
| 时间 | uTime/uFloatTime 固定为 0 | 实际累加 |
| 统计读取 | 手动 render 后立即读取 | 帧内自动重置后的值 |
| 用途 | 可复现截图/基线对比 | 发现真实运行行为（如粒子提交开销） |

两者统计差异（如 HUD 滞后一帧）由读取时机造成；粒子提交开销在两种方式下均存在。

## 6. Git 提交

- `4c52309`：Stage 6A 步骤 0
- `c8b49ec`：Stage 6A 步骤 1
- 6A.1 小范围修正将独立提交（待完成）

## 7. 已确认缺陷与待处理风险

- 已确认：Cancel 后 `Points.visible` 未复位，仍提交 60,000 点（shader discard，无视觉错误）。按反馈本轮不修改。
- 待处理风险：Stage 6B 中 Shader 坐标迁移必须覆盖完整变换链；全局阴影令牌；稳定 ID 命名空间；LOD/预算。

## 8. NOT_RUN

Firefox / Safari / 真机触摸 / Playwright / 60 FPS 目标；第二栋真实建筑；Stage 6B.2+。Shader 坐标效果测试将在 6B.1 执行，本阶段未标记通过。
