# Stage 6C 前置补充验证报告

> 日期：2026-11-29
> 授权：Stage 6B.5 审查反馈（前置补充验证）。
> 状态：阻塞性缺陷已定位并最小修复；补充验证完成，继续 Stage 6C 主体。

## 1. 相机 autoFit 数据异常

### 1.1 现象与根因（实际源码行号）

报告中的 aggregate Bounds `min=[-320,0,-20] max=[1020,120,20]`，几何中心 `[350,60,0]`，但实测 target `[0,170,0]`。

根因为两处 Legacy 残留，不是“相机数值有限即可”：

1. `src/app-shell.js:617-621`（原第 620 行）：`_initControls()` 用 `c.target`（CONFIG 的 `[0,330,0]`）覆盖 `_initCamera()` 解析出的 autoFit framing target。属于**显式 target 覆盖 + 相机适配顺序错误**。
2. `src/app-shell.js:714-728`（原第 719-728 行）：`_constrainCamera()` 把 target.y 钳到 `[0, agg.max[1]+50]`，`[0,330,0]` 被钳成 `[0,170,0]`；水平半径按 `site.groundSize*0.3` 钳制，会把平移 1000 m 的建筑目标拉回原点附近。属于**Intent/Legacy 默认约束误用于通用路径**。

### 1.2 最小修正

- `_initControls()` 改用 `this._initialCamera.target`（`app-shell.js:620-623`）。
- `refocus()` 使用 `this.camera.aspect` 而非 window 尺寸，使竖屏/自定义视口适配一致（`:170`）。
- 通用路径 target.y 下限取 `min(0, agg.min[1])`，水平上限取 `max(site*0.3, bounds 最大绝对 XZ + 50)`；Legacy 分支保持原行为（`:719-740`）。
- 通用路径相机最低高度使用 `camera.minY ?? agg.min[1]-50`，Legacy 仍为 2（`:741-744`）。

### 1.3 视锥实测（`tests/stage6c-frustum.html`）

所有 Bounds 角点投影到 NDC，四种条件全部 `behind=0` 且 `|x|,|y| ≤ 1`：

| 条件 | target | 期望中心 | NDC maxX / maxY |
|---|---|---|---|
| 横屏 16:9 | `[0,60,0]` | `[0,60,0]` | 0.1451 / 0.5977 |
| 竖屏 9:16 | `[0,60,0]` | `[0,60,0]` | 0.2502 / 0.3295 |
| 高塔 600 m + baseY=5 | `[100,310,-40]` | `[100,310,-40]` | 0.0419 / 0.5995 |
| 远距离双 Bounds ±1000 m | `[0,50,0]` | `[0,50,0]` | 0.3249 / 0.1012 |

动态 Bounds 更新：`_updateBounds()` + 两帧 `_frame()` 前后相机 position/target 完全相同，用户操作未被自动适配覆盖。

## 2. WebGL Context 与生命周期（`tests/stage6c-context.html`）

- AppShell 新增 `options.renderer` 注入与 `ownsRenderer` 所有权：外部 Renderer 只借用，不 dispose、不 forceContextLoss、不移除 canvas。
- 自有 Renderer 在 `dispose()` 中先 `forceContextLoss()` 再 `dispose()` 并移除 canvas；`contextmenu` 监听器改为可移除的绑定引用。
- 20 次正常生命周期（创建→渲染一帧→dispose）：canvas 峰值 0，期间 context lost 0，dispose 全部生效。
- 20 次快速压力（创建→立即 dispose×2）：canvas 峰值 0，最终 0。
- **浏览器 “Too many active WebGL contexts” 警告已消失**（42 条 console 消息中 error/warning 为 0）；不再通过隐藏警告获得 PASS。
- 初始化失败：`setup()` 抛错后外层捕获，调用 `dispose()`，renderer 置空、canvas 0。
- 外部 Renderer：shell dispose 后 `contextLost=false`、canvas 未被移除、shell 内部 renderer 引用置空。

## 3. Stage 6B.4 补充交付（提交 `b28de4f`）

实际修改文件与结果：

| 文件 | 内容 |
|---|---|
| `tests/stage6b4-mode-contract.html`（+120） | 可重复执行的模式状态脚本：`window.__modeContractResult` |
| `src/main-stage5.js`（+2/-1） | 用真实粒子状态 `setShowLock(state !== 'INTACT')` 驱动演出锁 |
| `test/stage6a-baseline.test.mjs`（+1/-1） | 解除对已授权修改文件的错误锁定 |
| `documentation/STAGE6B4_REPORT.md`（+9） | 补充能力语义、环境所有权、截图差异说明、Generic Burj NOT_RUN |
| `reports/STAGE6B4_TEST_REPORT.md`（+13） | 补充验证表格与 NOT_RUN 记录 |

实测：快速切换/中断/重复请求 PASS；真实粒子演出锁联动 PASS；A/B 演出、Cancel、解锁、销毁 PASS；能力缺失降级 PASS；环境所有权 PASS；Registry 重复注册保护 PASS。

未执行/仍缺：`真正的无损 PNG`（当时）、`真实 Burj 的 Generic 四模式集成`（留待 Stage 6C）已明确标记 NOT_RUN。

## 4. 配置与数据契约

- 新增纯函数 `src/world/app-settings.js`：`resolveAppSettings()` 对每个分段浅合并，绝不写入 CONFIG；`settingsSnapshot()` 用于回归断言。
- `test/stage6c-settings.test.mjs`：部分覆盖保留默认 near/far/position/environment/render；实例修改不污染 CONFIG；两个实例 shadow 独立。全部 PASS。
- Building Adapter 与 AppShell 输入的映射：Stage 6C 将由 WorldShell 从同一个 `adapter` 派生 `building` 描述（`root/bounds/height/baseY/surfaces/visualProvider`），不建立第二套独立建筑状态；详见 `STAGE6C_INTEGRATION_PLAN.md`。

## 5. 截图

- 通过 `canvas.toDataURL('image/png')` + 本地临时上传服务成功导出真正无损 PNG：`screenshots/stage6c-night-lossless.png`（800×696，PNG magic 89-50-4E-47，334,609 bytes）。未新增项目依赖。
- Stage 5 Night 固定条件已写入该 PNG，作为 Stage 6C 视觉逐像素对照基线。
- 浏览器截图工具本身仍返回 JPEG；后续凡使用工具截图的比较仍标注为 JPEG 差异，不称为严格像素等价。

## 6. 结论

前置补充验证无阻塞性缺陷；相机 target 缺陷已最小修复并通过视锥实测。继续 Stage 6C 单建筑 WorldShell 集成。

## 7. Stage 6D.1 前复核（2026-11-30）

| 要求 | 核实结果 | 分类 |
|---|---|---|
| WebGL Context 20 次创建销毁最终结果 | 正常生命周期 20 次 context lost 0、canvas 峰值 0；快速 20 次 canvas 峰值 0；42 条 console 中 error/warning 0。`forceContextLoss()` 只在自有 Renderer 上调用 | PASS |
| 外部 Renderer 所有权保护 | 注入 Renderer 在 shell dispose 后 context 未丢失、canvas 未被移除；`ownsRenderer=false` | PASS |
| settings 部分覆盖与配置隔离 | `resolveAppSettings()` 浅合并保留默认；实例修改不污染 CONFIG；两实例 shadow 独立；Node 测试通过 | PASS |
| Stage 6B.4 模式契约补充 | `tests/stage6b4-mode-contract.html` 全部 PASS（隔离、快速切换、中断、真实演出锁、能力缺失、环境所有权） | PASS |
| 重组 50% 为何报 DISINTEGRATING | 根因：`particle-system.js` 的 `setProgress()` 只按 progress 数值推断状态，忽略方向。`transitionFor(REASSEMBLE)` 的真实流程会给出 REASSEMBLING，报告中的 0.5 是测试直接设进度的产物。**已最小修正**：新增纯函数 `stateForProgress(state, progress)` 保留中间进度的方向；实测真实 `reassemble()` 在 50% 为 REASSEMBLING，直接 `setProgress(0.5)` 亦保持 REASSEMBLING | PASS（最小修正） |
| 完全粒子态 272 像素差的动画相位 | 对比脚本已把 Matrix `uTime`、粒子 `uTime`/`uFloatTime` 全部冻结为 0；差异仍为 272 像素（均值 0.01494/255），因此与相位无关，来源是两独立 WebGL 上下文的点精灵光栅化 | PASS（已控制相位） |

未重新开启粒子数学专项；hash-wrap 精度、GPU timer、跨 GPU 确定性仍为技术债。
