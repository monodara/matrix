# Stage 6C 前置补充测试报告

> 日期：2026-11-29
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化与静态

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 68/68（原 65 + settings 2 + stateForProgress 1；含本轮新增） | PASS |
| `node --check src/app-shell.js src/world/app-settings.js` | 通过 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口 three@0.160.0 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 冻结标签 | 未变 | PASS |

## 2. 相机 autoFit / 视锥

| 检查 | 实测 | 结果 |
|---|---|---|
| autoFit target = Bounds 几何中心 | 横屏/竖屏/高塔/远距双 Bounds 四例全部相等 | PASS |
| 所有 Bounds 角点在 NDC 内 | 全部 behind=0，maxAbsX≤0.3249、maxAbsY≤0.5977 | PASS |
| 横屏/竖屏 | 16:9 与 9:16 均通过 | PASS |
| 不同高度与 baseY | 120 m / 600 m(baseY=5) / 80 m(baseY=20) 均通过 | PASS |
| 远距离双 Bounds | ±1000 m 聚合，16 角点全部在视锥内 | PASS |
| refocus | 相机位姿更新有效 | PASS |
| 动态 Bounds 更新不覆盖用户相机 | `_updateBounds()`+2 帧后 position/target 完全不变 | PASS |

根因与修复见 `documentation/STAGE6C_PREREQUISITE_REPORT.md` §1。

## 3. WebGL Context / 生命周期

| 检查 | 实测 | 结果 |
|---|---|---|
| 20 次正常创建/销毁 | context lost 0，canvas 峰值 0，最终 0 | PASS |
| 20 次快速创建/销毁 | canvas 峰值 0，最终 0 | PASS |
| WebGL context 警告 | 42 条 console 中 error/warning 0 | PASS |
| 外部注入 Renderer | shell dispose 后外部 context 未丢失、canvas 未被移除 | PASS |
| 初始化失败清理 | setup 抛错被捕获，renderer=null，canvas 0 | PASS |
| dispose 幂等 | 重复 dispose 无异常 | PASS |

## 4. Stage 6B.4 补充（`b28de4f`）

| 检查 | 结果 |
|---|---|
| 可重复模式状态脚本 | PASS |
| 真实双实例 Particle 演出锁联动 | PASS |
| 独立 Cancel / 解锁 / 销毁 | PASS |
| Geometry 能力语义 | PASS |
| Environment 所有权 | PASS |
| 部分资源初始化失败清理 | NOT_RUN（本轮仅覆盖 AppShell 层失败清理；ModeController 专用覆盖层部分失败需 Stage 6C 实测） |
| 真实 Burj Generic 四模式 | NOT_RUN（Stage 6C） |

## 5. 配置契约与截图

| 检查 | 实测 | 结果 |
|---|---|---|
| settings 部分覆盖 | 默认参数保留、CONFIG 未被修改 | PASS |
| 多实例配置隔离 | shadow/render 引用独立 | PASS |
| 真正无损 PNG | `screenshots/stage6c-night-lossless.png`，800×696，PNG magic 正确 | PASS |
| 浏览器工具截图 | 仍为 JPEG，不作严格像素等价声明 | KNOWN_FAIL（环境限制，已用 PNG 导出绕过） |

## 6. Stage 6D.1 前复核

| 检查 | 实测 | 结果 |
|---|---|---|
| WebGL 20 次正常 / 20 次快速创建销毁 | context lost 0，canvas 峰值 0，error/warning 0 | PASS |
| 外部 Renderer 保护 | context 未丢失、canvas 未被移除 | PASS |
| settings 部分覆盖 / CONFIG 隔离 | Node 测试通过 | PASS |
| Stage 6B.4 模式契约 | `tests/stage6b4-mode-contract.html` 全 PASS | PASS |
| 重组 50% 状态 | 真实 `reassemble()` 流程实测 50% 为 REASSEMBLING；直接 `setProgress(0.5)` 亦为 REASSEMBLING（纯函数 `stateForProgress` 修正） | PASS |
| 粒子 272 像素差 | Matrix/粒子动画相位均冻结为 0 后差异仍在 → 非相位问题 | PASS |

## 7. Git 提交 ID

- 原前置补充：`0096df3`（`test(stage6c): fix camera autoFit target and verify prerequisites`）。
- Stage 6D.1 前补充：`786d52c`（`test(stage6d1): verify stage6c prerequisites and fix reassemble state inference`）。
- 历史：6B.4 补充 `b28de4f`；6B.5 `b0e13eb`、`082b97d`。
