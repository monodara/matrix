# 架构审计后续验证（2026-11-29）

> 目的：补齐 `整体审计` 答复中“审计方法与局限”列出的可执行缺口，并把该段改为准确的验收状态说明。
> 原则：未运行标记 NOT_RUN，不伪造数据；所有数值来自本机实测。

## 1. 验证环境

| 项 | 值 |
|---|---|
| 系统 | Windows |
| 浏览器 | OpenCode 内置 Chromium（headless） |
| WebGL | WebGL2，ANGLE / AMD Radeon 890M / Direct3D11 |
| 视口 / DPR | 800 × 696 / 1 |
| 本地服务 | `python -m http.server`（HTTP，非 file://） |

## 2. 已完成验证

### 2.1 浏览器运行时覆盖（此前仅 1 项，现已扩展）

| 检查 | 实测 | 结果 |
|---|---|---|
| Stage 1 入口 | `pp.tiers is not iterable`，错误面板可见 | FAIL（既有归档问题，已记入 README） |
| Stage 2 / 3 / 4 / 5 入口 | `__burjReady=true`，751,208 三角形，无 console error/warning | PASS |
| Stage 1 失败后再开 Stage 5 | Stage 5 正常启动、切 NIGHT、按 P 进入 DISINTEGRATING、零错误 | PASS（故障隔离确认） |
| Stage 3/4 `M` 切换 | 叠加层与 HUD MODE 同步 | PASS |
| Stage 5 `1`–`4` / `M` / `P` / `R` / `C` | 模式、HUD、粒子状态均正确 | PASS |
| 模式中断插值 | NIGHT t≈0.42 切 GEOMETRY：透明度 0.417 → 0.417（修复前 1.0） | PASS |

### 2.2 标准化性能基准（新增）

方法：每模式切换后等待 1.8 s 过渡 + 1.5 s 预热，再用 `requestAnimationFrame` 采样 5 s 帧间隔；统计平均 FPS、平均帧时间与 P95。

| 入口 / 模式 | FPS | 平均帧 | P95 | Draw calls | 绘制三角形 | geometries / textures |
|---|---|---|---|---|---|---|
| Stage 2 DAY（基线） | 31.8 | 31.45 ms | 31.8 ms | 27 | 752,402 | 16 / 6 |
| Stage 5 DAY | 32.0 | 31.25 ms | 31.9 ms | 34 | 871,682 | 20 / 6 |
| Stage 5 NIGHT | 31.8 | 31.44 ms | 31.8 ms | 33 | 871,670 | 20 / 6 |
| Stage 5 GEOMETRY | 32.0 | 31.25 ms | 31.9 ms | 12 | 120,462 | 20 / 6 |
| Stage 5 MATRIX | 32.0 | 31.25 ms | 31.9 ms | 31 | 406,662 | 23 / 7 |

结论与限制：

- 四种模式与 Stage 2 基线的帧时间几乎相同（约 31.3 ms / 32 FPS），说明该 headless 环境存在约 32 FPS 的 vsync/调度上限，**不能据此推断真实设备能否达到 60 FPS**，也不能用 FPS 区分模式开销。
- 可用于横向比较的指标是资源量：Stage 5 DAY 比 Stage 2 多 7 个 draw call、约 119k 绘制三角形、4 个 geometry（Matrix 表面副本 + Night/Geometry 覆盖层常驻）；GEOMETRY 因隐藏实体降至 120k 三角形，MATRIX 约 407k。未发现数量级退化。

### 2.3 长时间生命周期压测（新增）

对 Stage 5 连续执行 **100 轮模式切换**（每轮含一次中途反向切换）+ **50 次完整解构/重组**，使用加速的 `update(0.05)` 推进以避免实时等待。

| 检查 | 结果 |
|---|---|
| geometries（前 → 后） | 20 → 20，无增长 |
| textures（前 → 后） | 6 → 6，无增长 |
| 结束时状态 | `mode=DAY`、`state=INTACT`、`progress≈0`、`matrix.active=false`、幕墙可见、阴影开、曝光 0.55 |
| console error / warning | 0 |

### 2.4 单元测试

`node --test test/*.test.mjs`：**24/24 通过**（状态机、稳定 ID、配额、项目结构、importmap 一致性、模式插值、可见性单一所有者、覆盖层剔除、缓存、工程卫生与键位映射守卫）。

**修复后复测**：零透明度覆盖层剔除后，Stage 2/3/4/5 的 Day 模式均为 **27 draw calls / 752,402 三角形**，与 Stage 2 基线完全一致（修复前 Stage 5 DAY 为 34 / 871,682）。上表性能数据为修复前基准，保留作对照。
`node tools/sync-importmap.mjs --check`：5 个入口均为 three@0.160.0。

## 3. 仍未运行（NOT_RUN）

| 项 | 原因 | 关闭条件 |
|---|---|---|
| Firefox / Safari | 本机未安装（仅 Chromium 内核；Edge 虽存在但同为 Chromium，不增加引擎覆盖）；Safari 无 Windows 版本 | 在对应设备/环境运行同一冒烟清单，或批准安装 Playwright 浏览器 |
| 真实移动设备 / 触摸 | 无真机；未做触摸事件与 DPR>1 的实机验证 | 提供真机或批准移动端自动化 |
| 60 FPS 目标 | 当前 headless 环境被约 32 FPS 上限限制 | 在目标桌面设备上用同一方法复测 |
| Playwright 浏览器自动化 | 未安装依赖（项目约束：不自动安装） | 用户明确批准安装 |
| 长时间真实时间压测 | 采用加速 update 推进，未做数小时的真实挂载 | 如有需要，安排长时运行任务 |

## 4. 修正后的“审计方法与局限”段落

> **审计方法与局限**：静态审查覆盖全部 `src/*.js`、5 个 HTML 入口、文档与测试报告；依赖图无环、资源所有权与 dispose 幂等性经源码确认。浏览器实测在本机 headless Chromium（800×696、DPR 1、AMD Radeon 890M）完成：5 个入口启动、Stage 3/4/5 模式与演出交互、Stage 1 故障隔离、模式中断插值回归、5 组 5 秒性能采样，以及 100 轮模式切换 + 50 次演出的生命周期压测（geometry/texture 计数稳定、零错误）。已补入 `reports/AUDIT_VERIFICATION.md` 与 24 项 Node 自动化测试。剩余可修复项（调试可见性所有权、`setProgress` 状态空洞、零透明度覆盖层、材质去重、每帧分配、工程卫生）已于同日修复并回归，见 `documentation/STAGE5_REPORT.md` §9。**未运行**：Firefox / Safari、真实移动设备与触摸、60 FPS 目标（当前环境约 32 FPS 上限）、Playwright 自动化、数小时真实时间压测；这些项在本文中明确标为 NOT_RUN，不以静态检查或加速模拟替代。
