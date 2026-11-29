# Stage 6B.4 测试报告

> 日期：2026-11-29
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化与静态

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 58/58 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口 three@0.160.0 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 永久冻结基线 | 未变 | PASS |

## 2. Legacy Stage 5 四模式回归

固定条件：800×696 / DPR 1、相机 `(760,210,1150)→(0,330,0)`、seed 20100104、uTime=0。

| 模式 | calls | triangles | points | HUD | 与 Stage 6A 基线建筑区域像素差 |
|---|---:|---:|---:|---|---:|
| Day | 27 | 752,402 | 0 | STAGE 5 · DAY | 0.0000 |
| Night | 31 | 871,670 | 0 | STAGE 5 · NIGHT | 1.0845 / 255 |
| Geometry | 7 | 1,182 | 0 | STAGE 5 · GEOMETRY | 0.0000 |
| Matrix | 24 | 287,382 | 0 | STAGE 5 · MATRIX | 0.0000 |

截图：`screenshots/stage6b4-01..04.jpg`。Night 差异来自 HUD 文本/JPEG 编码，建筑画面无可见回归。

## 3. 双实例与模式隔离

| 检查 | 实测 | 结果 |
|---|---|---|
| A=NIGHT，B=MATRIX | 独立模式、独立覆盖层 | PASS |
| A 演出锁 `setShowLock(true)` | A.setMode(GEOMETRY) 返回 false，A 保持 NIGHT；B 可切 GEOMETRY | PASS |
| A Cancel/解锁后切模式 | 正确进入 GEOMETRY，root 可见性按模式 | PASS |
| A dispose 两次 | 无异常；B 模式/覆盖层不变；scene children 4→3 | PASS |
| environment spy | apply 24 次/snapshot 6 次；全局 exposure/background 未变 | PASS |
| 缺少 Night/Geometry 能力 | 空覆盖层，无 Burj 风格灯光/线框误生成 | PASS |
| 缺少 nightProfile 数据 | 初始化不抛错，安全降级 | PASS |

截图：`screenshots/stage6b4-05-dual-modes.jpg`（A=Night 窗格，B=Geometry 线框）。

## 4. 生命周期

| 检查 | 实测 | 结果 |
|---|---|---|
| 20 次四模式循环 | 最终均到达目标；geometries 16→16、textures 6→6、programs 11→11 | PASS |
| 过渡中 dispose | 幂等，无异常 | PASS |
| 演出中 dispose | 保持 Stage 6B.3 结果 | PASS |
| 初始化失败清理 | 畸形 nightProfile 不抛错；空覆盖层 | PASS |
| 资源统计 | 各模式 calls/triangles/points 与 Stage 5 基线一致 | PASS |
| INTACT / Cancel / 重组完成 | 0 points；完全粒子态建筑几何停止提交 | PASS |

## 5. 旧版入口回归

| 入口 | ready | 三角形 | console 错误/警告 |
|---|---|---|---:|
| index-stage1.html | false | — | 3（KNOWN_FAIL） |
| index-stage2-test.html | true | 751,208 | 0 |
| index-stage3.html | true | 751,208 | 0 |
| index-stage4.html | true | 751,208 | 0 |
| index-stage5.html | true | 751,208 | 0 |

## 6. Git 提交 ID

- Stage 6B.4：`8381ea9`（`feat(stage6b4): generalize ModeController to per-building states`）。
- 历史：6B.3.2 `3b6bb2a`、文档 `3a311a5`。

## 7. NOT_RUN / 技术债

- World Environment Controller、AppShell/WorldShell、LOD、第二栋真实建筑：未授权。
- Firefox/Safari/真机/Playwright/60 FPS：NOT_RUN。
- Night/Geometry 专用粒子演出：未实现，沿用 Stage 4/5 降级行为。
- 浮点 hash wrap、Vertex/Fragment GLSL 分歧、跨 GPU/浏览器确定性、GPU timer 性能：技术债/NOT_RUN。
- 真正无损 PNG 截图：截图工具只返回 JPEG，NOT_RUN；已用建筑/HUD 分区像素差说明 1.0845/255 的来源。
- 真实 Burj 的 Generic ModeController 四模式集成：NOT_RUN（留待 Stage 6C）。

## 8. 补充验证（`tests/stage6b4-mode-contract.html`）

| 检查 | 实测 | 结果 |
|---|---|---|
| 快速切换/中断/重复请求 | A 中断后进入 MATRIX，B 保持 GEOMETRY；重复请求返回 false | PASS |
| 真实粒子演出锁联动 | A DISINTEGRATING → `showLock=true`，A.setMode 被拒；B 仍可切 NIGHT | PASS |
| A/B 演出、Cancel、解锁、销毁 | Cancel 后 A/B 均 INTACT、0 points；A 解锁后可切 GEOMETRY；A dispose 后 B 仍 ready/INTACT/NIGHT | PASS |
| 能力缺失语义 | malformed night / 无 wireframe / custom wireframe 均安全切换 | PASS |
| environment 所有权 | 31 次请求但全局 exposure 未变 | PASS |
| Registry 重复注册 | 拒绝 | PASS |
