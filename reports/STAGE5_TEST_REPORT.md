# Stage 5 测试报告

> 日期：2026-11-28（初版）；2026-11-29 补充架构收敛后的回归
> 环境：Windows + OpenCode 内置 Chromium，本地 HTTP，800×696，DPR 1。
> 原则：未运行标记 NOT_RUN，不伪造数据。

## 1. 静态检查

| 项 | 结果 |
|---|---|
| `node --check src/mode-controller.js` / `src/main-stage5.js` | PASS |
| `git diff --check` | PASS |

## 2. 浏览器启动

| 入口 | 结果 |
|---|---|
| `index-stage5.html` | `__burjReady=true`，无错误面板，粒子 60,000 准备完成 |
| 控制台 | 无 error / warning |

## 3. 四模式切换

| 模式 | 曝光 | 背景 | 天空 | 阴影 | 幕墙 | Matrix |
|---|---|---|---|---|---|---|
| DAY | 0.55 | null | 是 | 是 | 可见 | 关 |
| NIGHT | 0.55 | `050b18` | 否 | 否 | 可见 | 关 |
| GEOMETRY | 0.3 | `0a1016` | 否 | 否 | 可见 | 关 |
| MATRIX | 0.18 | `020806` | 否 | 否 | 隐藏 | 开 |
| 回到 DAY | 0.55 | null | 是 | 是 | 可见 | 关 |

相机位置四模式切换前后完全一致：**PASS**。

| 检查 | 实测 | 结果 |
|---|---|---|
| 覆盖层显隐 | NIGHT：night opacity 1 / geo 0；GEOMETRY：night 0 / geo 1 | PASS |
| Night 窗格 / 光带 / 洗墙 | 12,000 个窗格平面 + 11,880 段水平光带 + 35,640 个洗墙三角形（三级柔和渐变，透明度 0.6） | PASS |
| 过渡中断 | MATRIX 过渡中切回 DAY，最终恢复 DAY 全部参数 | PASS |
| Geometry 线段数 | 约 46,137 条（楼层环、竖棱、退台、裙楼 + spire LatheGeometry 塔尖） | PASS |
| Geometry 塔尖 | 线框最高 y = 828 m，尖塔顶点数 6,183 | PASS |
| Geometry 实体隐藏 | 该模式隐藏不透明建筑主体，线框 `depthTest=false`，全息蓝图可见 | PASS |

## 4. 演出协调

| 检查 | 实测 | 结果 |
|---|---|---|
| MATRIX 下解构 | 演出全程 `matrix.active=true` | PASS |
| 演出期间模式锁定 | 派发 `1` 键后模式仍为 MATRIX，`state=PARTICLES` | PASS |
| 重组后 | `mode=MATRIX`、`matrix.active=true`、`state=INTACT` | PASS |

## 5. 生命周期与回归

| 检查 | 实测 | 结果 |
|---|---|---|
| 20 次模式切换 + 演出 | geometries 18→18，textures 6→6，`err=null` | PASS |
| `dispose()` 幂等 | 两次无异常 | PASS |
| Stage 2 入口 | 正常启动，751,208 三角形 | PASS |
| Stage 3 入口 | 正常启动 | PASS |
| Stage 4 入口 | 正常启动 | PASS |
| Stage 5 入口 | 正常启动 | PASS |
| Generator / 冻结基线 | 未修改 | PASS |

## 6. 截图

| 文件 | 内容 |
|---|---|
| `screenshots/stage5-01-day.jpg` | Day |
| `screenshots/stage5-02-night.jpg` | Night（受控窗格灯光） |
| `screenshots/stage5-03-geometry.jpg` | Geometry（Y 形技术线框） |
| `screenshots/stage5-04-matrix.jpg` | Matrix |

均为实际生成。HUD 每 0.25 s 更新，快速切换后截图文本可能滞后一帧；渲染画面为当前模式。`stage5-02-night.jpg` 已更新为包含洗墙光带的版本。

## 7. 未运行测试（NOT_RUN）

| 项 | 原因 |
|---|---|
| 标准化 FPS / GPU 时间 | 未做正式基准，不伪造 |
| Firefox / Safari / 真实移动设备 | 环境仅 Chromium |
| WebGL 上下文丢失恢复 | 需主动 GPU 重置，本环境不稳定 |
| Night/Geometry 专属粒子演出视觉 | 未在本阶段范围 |
| 逐楼层全量线框 | 采用每 2 层取环以控制线段数 |

## 8. 结论

Stage 5 四模式整合范围内测试通过并人工验收通过。

## 9. 2026-11-29 架构收敛回归

| 检查 | 实测 | 结果 |
|---|---|---|
| 五个入口启动 | Stage 2/3/4/5 `__burjReady=true`，三角形 751,208，无 console 错误/警告 | PASS |
| Stage 1 归档入口 | `pp.tiers is not iterable`（旧生成器错误，非本轮改动引入） | FAIL（已记入 README 已知限制） |
| Stage 3 M 键 | `matrix.active` 与 HUD MODE 同步切换 | PASS |
| Stage 4 M / P / R / C | 模式切换与 DISINTEGRATING → REASSEMBLING 正常 | PASS |
| Stage 5 1–4 / M | HUD MODE 随 `modeController.mode` 更新；Matrix 曝光 0.18、阴影关、矩阵激活 | PASS |
| Stage 5 演出 | MATRIX 下 P → `state=PARTICLES` / progress=1；R → `INTACT` / progress=0 | PASS |
| 过渡中断 | NIGHT t≈0.42 时切 GEOMETRY：窗格 opacity 0.417 → 0.417（修复前跳到 1.0） | PASS |
| 阴影失效 | 模式切换改变 `sun.castShadow` 时设置 `shadowMap.needsUpdate` | PASS（静态 + 运行时状态） |
| `node --test test/*.test.mjs` | 24/24 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 个入口均为 three@0.160.0 | PASS |

## 10. 剩余缺陷修复回归（2026-11-29）

| 检查 | 实测 | 结果 |
|---|---|---|
| 调试视图与模式切换互不覆盖 | V → `particles` 后切 NIGHT / 回 DAY，建筑始终隐藏；V → `both` 后恢复可见 | PASS |
| `setProgress(0.5)` | `state=DISINTEGRATING`（修复前为 INTACT）；C 后回到 INTACT | PASS |
| 零透明度覆盖层剔除 | DAY：night/geometry 组均不可见；NIGHT / GEOMETRY 各自仅对应组可见 | PASS |
| Day 绘制开销 | 四个入口均 27 draw calls / 752,402 三角形，与 Stage 2 基线一致（修复前 34 / 871,682） | PASS |
| 单元/结构测试 | 24/24 | PASS |

## 11. 模式键/过滤键冲突回归（2026-11-29）

| 检查 | 实测 | 结果 |
|---|---|---|
| 按 `2` 进入 Night | `uCategoryFilter` 保持 −1（修复前变为 2） | PASS |
| 按 `1` 回 Day | `uCategoryFilter` 保持 −1（修复前变为 1） | PASS |
| Night → Day 后按 `P` 解构 | 60,000 粒子全程可见，塔尖到底座均有扩散；`uCategoryFilter=-1` | PASS |
| `Shift+1` | 只过滤 spire，`mode` 不变 | PASS |
| `node --test test/*.test.mjs` | 24/24（含 4 项键位测试） | PASS |

## 12. Night 覆盖层随演出淡出回归（2026-11-29）

| 检查 | 实测 | 结果 |
|---|---|---|
| Night 下解构前 | 窗格 opacity 1，group 可见 | PASS |
| Night 下 progress=1 | 窗格 opacity 0，group 不可见 | PASS |
| 重组回 progress=0 | 窗格 opacity 1，group 可见，mode 仍为 NIGHT | PASS |
| `showVisibilityScale` | 0→1、0.5→0.5、1→0，越界与 NaN 有兜底 | PASS |
| 单元测试 | 24/24 | PASS |
| 用户目视预览 | Night 解构时灯光消失、重组后恢复 | PASS（2026-11-29） |

性能基准、100 轮生命周期压测与跨浏览器 NOT_RUN 清单见 `reports/AUDIT_VERIFICATION.md`。
