# Stage 4C 测试报告

> 日期：2026-11-28
> 环境：Windows + OpenCode 内置 Chromium，本地 HTTP，800×696，DPR 1。
> 原则：未运行标记 NOT_RUN。

## 1. 静态检查

| 项 | 命令 | 结果 |
|---|---|---|
| 语法 | `node --check` × 4 个修改文件 | PASS |
| 4A 单元测试 | `node --test test/stage4a-utils.test.mjs` | 7/7 PASS（沿用，未改纯函数） |
| diff 检查 | `git diff --check` | PASS |

## 2. 浏览器运行

| 检查 | 实测 | 结果 |
|---|---|---|
| `index-stage4.html` 启动 | `__burjReady=true`，粒子 ready，60,000 粒子 | PASS |
| 控制台 | 无 error / warning，无 Shader 编译错误 | PASS |
| Matrix 进入 | `matrix.active=true`，曝光 0.18 | PASS |

## 3. Matrix 直接解构与重组

| 检查 | 实测 | 结果 |
|---|---|---|
| 演出期间 Matrix 保持激活 | 完整解构→重组全程 `matrix.active=true` | PASS（未退出 Matrix） |
| 字符与建筑同步 | progress 0.909 时 `matrix.uDissolve=0.909` | PASS |
| 绿色像素 | Matrix 完整 3,578 → 溶解中 10,416 → 重组后 3,578 | PASS |
| 重组后字符恢复 | `matrix.uDissolve=0`，Matrix 仍激活 | PASS |
| 幕墙粒子隐藏 | `uHideFacade=1`（Matrix 激活时） | PASS |
| 模式锁定 | 演出中派发 `m` 键事件，`matrix.active` 不变 | PASS |

## 4. 生命周期

| 检查 | 实测 | 结果 |
|---|---|---|
| 10 次演出循环 | geometries 20→20，textures 7→7，`err=null` | PASS |
| `dispose()` 幂等 | 连续两次无异常 | PASS |
| 状态机 | `INTACT → PARTICLES → INTACT` 正确 | PASS |

## 5. 回归

| 入口 | 结果 |
|---|---|
| `index-stage2-test.html` | 正常启动，751,208 三角形，无错误 |
| `index-stage3.html` | 正常启动，统计一致，无错误 |
| `index-stage4.html` | 正常启动，统计一致，无错误 |

冻结 Generator 与 Stage 2/3/4A/4B 产物未受影响：**PASS**。

## 6. 截图留档

| 文件 | 内容 |
|---|---|
| `screenshots/stage4c-01-matrix-intact.jpg` | Matrix 字符流完整 |
| `screenshots/stage4c-02-matrix-dissolve-50.jpg` | Matrix 下 50% 溶解，字符随上半部消失 |
| `screenshots/stage4c-03-matrix-particles.jpg` | 完全粒子态 |

均为本次实际生成。HUD 每 0.25 s 更新，快速 `setProgress()` 截图时状态文本可能滞后一帧。

## 7. 未运行测试（NOT_RUN）

| 项 | 原因 |
|---|---|
| 标准化 FPS / GPU 时间基准 | 未做正式预热与固定视角测量，不伪造数据 |
| Firefox / Safari / 真实移动设备 | 环境仅提供 Chromium |
| WebGL 上下文丢失恢复 | 需主动触发 GPU 重置，本环境不稳定 |
| 字符随粒子飘走的完整方案 | 超出 4C 范围（当前字符随溶解边界 discard） |
| Stage 5 四模式整合 | 未批准、未实现 |

## 8. 结论

Stage 4C 范围内全部测试通过：Matrix 下可直接解构与重组，字符与建筑同步，模式锁定与资源稳定性正常，Stage 2/3 未受影响。

**等待人工视觉验收；未经批准不进入 Stage 5。**
