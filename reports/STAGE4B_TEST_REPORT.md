# Stage 4B 测试报告

> 日期：2026-11-28
> 环境：Windows + OpenCode 内置 Chromium，本地 HTTP，800×696，DPR 1。
> 原则：未运行标记 NOT_RUN；不为通过测试降低标准。

## 1. 自动化测试

| 项 | 命令 | 结果 |
|---|---|---|
| 4A 纯函数测试 | `node --test test/stage4a-utils.test.mjs` | **7/7 PASS**（状态机、稳定 ID、配额） |
| 语法检查 | `node --check src/dissolve-material.js` / `particle-system.js` / `main-stage4.js` | PASS |
| diff 检查 | `git diff --check` | PASS |

## 2. 浏览器运行

| 检查 | 实测 | 结果 |
|---|---|---|
| `index-stage4.html` 启动 | `__burjReady=true`，错误面板未显示，粒子 `ready=true`，`total=60000` | PASS |
| 控制台 | 无 error / warning，无 Shader 编译错误 | PASS |
| `getStats()` | 与 Stage 4A 一致（751,208 / 1,149,369 / 51,440） | PASS |

## 3. 采样与阈值

| 检查 | 实测 | 结果 |
|---|---|---|
| `aRelease` 分布 | min 0.017 / max 0.92 / avg 0.349；count 60,000；NaN 0 | PASS |
| CPU/GPU 阈值一致 | 共用同一 noise 函数与常量（CPU 版逐行对应 GLSL）；数值分布合理 | PASS（公式级） |
| 从上往下解构 | 四个高度带平均 `aRelease`：底部 0.816 → 0.588 → 0.423 → 顶部 0.254；高处阈值更小、先释放 | PASS |
| 粒子向上飘散且无圆环/下落 | `aScatter.y` 取绝对值，只向上半空间扩散；重心持续上移、无回落 | PASS |
| 粒子最终完全消失 | 0/1.5/3/4.5/6/7.5 s 绿色像素：20,753 → 20,920 → 16,980 → 10,643 → 2,074 → **0**；不再飘在空中 | PASS |
| 重组无残留 | `uFloatTime` 在重组后归零，状态回到 INTACT | PASS |
| 九类采样 | 沿用 4A 结果，全部 > 0 | PASS |

## 4. 空间解构与同步

| 进度 | 绿色粒子像素（调参后） | 观察 |
|---|---|---|
| 0（完整） | 0 | 建筑完整 |
| 0.25 | 尖塔顶部粒子释放（从上往下） | 25% 截图确认顶部先出现粒子 |
| 0.50 | 上半部粒子释放 | 50% 截图确认溶解前沿下移 |
| 0.75 | 中部粒子释放（释放后逐渐变细变淡） | 75% 截图确认 |
| 1.00（粒子态） | 9,718 | 分散点云，不再为实心绿柱 |

结论：粒子按阈值释放、与建筑 dissolve 同源；用户反馈“完全粒子态太集中”后已调参（`spread` 75→300、`drift` 6→18，释放后点尺寸 ×0.5、透明度 ×0.65），绿色像素在 100% 时从 22,640 降至 9,718，呈点云状，**PASS**。

| 检查 | 实测 | 结果 |
|---|---|---|
| 材质克隆 | 解构时 17/17 Mesh 材质被替换为克隆 | PASS |
| 材质恢复 | 重组后 17/17 恢复为原引用（逐 Mesh 严格相等） | PASS |
| 共享材质未被修改 | glass/podiumGlass、fins/trim 原材质引用保持 | PASS |
| 阴影 | 解构中 `castShadow=false`；重组后 `true` 且 `needsUpdate` | PASS |
| Day 外观恢复 | 重组后画面与初始逐像素差异 **0** | PASS |

## 5. 状态机与生命周期

| 检查 | 实测 | 结果 |
|---|---|---|
| `disintegrate()` 60×0.05s | `state=PARTICLES`, progress=1, shadow=false | PASS |
| `reassemble()` 60×0.05s | `state=INTACT`, progress=0, shadow=true | PASS |
| 中途反向连续性 | 从 progress=0.455 反向，最大单帧跳变 0.0227 | PASS（无跳变） |
| 重复触发保护 | 相同状态调用返回 false，无重建 | PASS |
| 10 次演出循环 | `err=null`；geometries 17→17，textures 6→6 | PASS（无持续资源增长） |
| `dispose()` 幂等 | 连续两次无异常；建筑资源数量不减少 | PASS |

## 6. 回归

| 入口 | 结果 |
|---|---|
| `index-stage2-test.html` | 正常启动，751,208 / 1,149,369，无错误 |
| `index-stage3.html` | 正常启动，统计一致，无错误 |
| `index-stage4.html` | 正常启动，统计一致，无错误 |

冻结 Generator 与 Stage 2/3 入口未被修改：**PASS**。

## 7. 截图留档

| 文件 | 内容 |
|---|---|
| `screenshots/stage4b-01-intact.jpg` | 完整建筑 |
| `screenshots/stage4b-02-dissolve-25.jpg` | 25% 溶解 |
| `screenshots/stage4b-03-dissolve-50.jpg` | 50% 溶解 |
| `screenshots/stage4b-04-dissolve-75.jpg` | 75% 溶解 |
| `screenshots/stage4b-05-particles.jpg` | 完全粒子态 |
| `screenshots/stage4b-06-reassembled.jpg` | 重组完成 |

均为本次实际生成。注意 HUD 每 0.25 s 更新，快速 `setProgress()` 后截图中的状态文本可能滞后一帧；渲染画面为当前进度。

## 8. 未运行测试（NOT_RUN）

| 项 | 原因 |
|---|---|
| Matrix 模式下解构 / 重组 | 属于 4C，未获批准、未实现 |
| 标准化 FPS / GPU 时间基准 | 未做正式预热与固定视角测量，不伪造数据 |
| Firefox / Safari / 真实移动设备 | 环境仅提供 Chromium |
| WebGL 上下文丢失恢复 | 需主动触发 GPU 重置，本环境不稳定 |
| 溶解阴影精确同步 | 当前采用“关闭阴影”方案，未做自定义 depth material |
| z-fighting / 悬浮的人眼判定 | 已提供截图供人工审查，像素统计不能替代人眼 |

## 9. 结论

Stage 4B 范围内全部测试通过；建筑空间溶解与粒子释放由同一阈值同步，材质与阴影可恢复，状态机连续、资源稳定，Stage 2/3 未受影响。

**等待人工视觉验收；未经批准不得进入 4C。**
