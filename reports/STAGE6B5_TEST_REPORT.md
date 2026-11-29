# Stage 6B.5 测试报告

> 日期：2026-11-29
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化与静态

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 63/63（原 58 + Bounds 5） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口 three@0.160.0 | PASS |
| `node --check src/app-shell.js src/world/bounds.js` | 通过 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 永久冻结基线 | 未变 | PASS |

## 2. Legacy 回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage1.html | false | — | 3（KNOWN_FAIL） |
| index-stage2-test.html | true | 751,208 | 0 |
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |

Stage 5 固定条件四模式：Day 27/752,402/0、Night 31/871,670/0、Geometry 7/1,182/0、Matrix 24/287,382/0（calls/triangles/points），曝光 0.55/0.55/0.3/0.18，与基线一致。截图：`screenshots/stage6b5-01..04.jpg`。Day/Matrix 解构重组、0 points 提交量优化、完全粒子态隐藏建筑几何均保持。

## 3. Bounds 纯函数测试（5/5 PASS）

- 无效/空 Bounds 安全返回 null。
- 绕 Y 旋转 90° + 平移 1000 m 的世界 AABB 包含完整角点（不是中心加平移）。
- 两个远距离建筑聚合、正负 baseY、多 Bounds 聚合正确。
- 横/竖屏宽高比影响 cameraFraming 距离；不改输入对象。
- 粒子动画 Bounds 独立于建筑 Bounds。

## 4. 通用 AppShell（`tests/stage6b5-appshell.html`）

| 检查 | 实测 | 结果 |
|---|---|---|
| 双建筑 world AABB | A 旋转 90°：`[980,0,-20]…[1020,120,20]`；B baseY=20：`[-320,20,-20]…[-280,100,20]` | PASS |
| Scene aggregate | `[-320,0,-20]…[1020,120,20]` | PASS |
| autoFit 相机 | position `[1742.7,693.0,2532.1]`，target `[0,170,0]`，数值有限 | PASS |
| refocus | 更新后相机位姿有效 | PASS |
| statsProvider HUD | height `120.0 m`、modelTris `24` | PASS |
| pause / hidden | `_frame()` 跳过，updater 调用数不增长 | PASS |
| 外部资源 | dispose 后 `external.disposed=0` | PASS |
| 幂等 dispose / canvas | dispose 两次后 canvas 0；20 次创建销毁后 canvas 0 | PASS |
| 空场景 | aggregate=null，相机数值有限，不崩溃 | PASS |

截图：`screenshots/stage6b5-05-bounds.jpg`（两个不同高度/朝向 mock 建筑 + 自动适配相机）。

## 5. 生命周期与资源

- 单一 renderer / 单一 RAF；updaters 仅在未暂停时调用。
- dispose 取消 RAF、移除 resize/orientationchange/pagehide/keydown/visibilitychange/contextlost、释放 controls/PMREM/场地/阴影贴图，幂等。
- 20 次快速创建销毁出现浏览器 “Too many active WebGL contexts” 警告：压力测试方式导致，记录为限制；释放后 canvas 数量为 0。
- Context restored 仍不完整：保持现状，NOT_RUN。

## 6. Git 提交 ID

- Stage 6B.4 补充：`b28de4f`
- Stage 6B.5：`b0e13eb`（`feat(stage6b5): generalize AppShell with bounds and lifecycle contracts`）。
- 历史：6B.4 `8381ea9`、6B.3.2 `3b6bb2a`。

## 7. NOT_RUN / 技术债

- Stage 6C WorldShell、多建筑世界调度、LOD、第二栋真实建筑：未授权。
- Firefox/Safari/真机/Playwright/60 FPS、无损 PNG：NOT_RUN。
- 浮点 hash wrap、Vertex/Fragment GLSL 分歧、跨 GPU/浏览器确定性、GPU timer：技术债/NOT_RUN。
- 真实 Burj 的 Generic ModeController 四模式集成：NOT_RUN（Stage 6C）。
