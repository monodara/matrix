# Stage 6C 人工验收基线（指针说明）

本目录遵循 `AGENTS.md` 基线约定：**不存放源码副本**，验收内容由不可移动的 git 标签承载。

| 项 | 值 |
|---|---|
| 标签名 | `stage6c-accepted`（附注标签，建立后不得移动/删除） |
| 指向提交 | 以 `git rev-parse stage6c-accepted^{commit}` 为准；主体实现 `17044c5`，文档补记 `dc0e6de`，本 README 随标签提交 |
| 前置补充提交 | `0096df3`（相机 autoFit target 修复、WebGL context 生命周期、配置隔离、无损 PNG） |
| 标签说明 | Stage 6C accepted baseline: single-building WorldShell, real Burj via generic path |
| 基线性质 | 技术验收通过；用户已打开 `index-world.html` 预览，本轮反馈未指出视觉差异。标签按 Stage 6D.1 授权建立，作为单建筑行为回归基准 |

## 1. 固定测试条件

- Three.js r160（CDN importmap，`src/config.js` 中 `THREE_VERSION` 为唯一版本源）。
- 视口 800×696，DPR 1。
- 相机位置 `(760,210,1150)`，观察目标 `(0,330,0)`。
- 建筑 seed `20100104`，粒子质量 `mid`。
- Matrix 动画 `uTime=0`；粒子 `uTime=0`、`uFloatTime=0`（对照 PNG 已冻结相位）。
- 环境/曝光与 Stage 5 相同：Day 0.55、Night 0.55、Geometry 0.30、Matrix 0.18。

## 2. Generator 与测试

- `src/burj-generator-stage2-final.js` SHA-256：`3447DDD44484F636C0AABCAC87F9BC6DAB6BDBA6BC59DACF28E3E6DE932F6C4A`（与 `stage5-accepted` 一致）。
- `node --test test/*.test.mjs`：**67/67 PASS**（原 Stage 6B.5 63 项 + 前置 2 项 + World Runtime 2 项）。
- `node tools/sync-importmap.mjs --check`：6 入口版本一致。
- Stage 2/3/4/5 入口零 console 错误；Stage 1 保持 `KNOWN_FAIL`。

## 3. Renderer 统计（Stage 5 = World）

| 模式 | Draw Calls | Triangles | Points |
|---|---:|---:|---:|
| Day | 27 | 752,402 | 0 |
| Night | 31 | 871,670 | 0 |
| Geometry | 7 | 1,182 | 0 |
| Matrix | 24 | 287,382 | 0 |

演出关键帧：dissolve50 / reassemble50 / cancel（INTACT）均为 0 points 提交建筑几何；完全粒子态 60,000 points，已溶解建筑停止提交。

## 4. PNG 对照（无损）

使用 `canvas.toDataURL('image/png')` 导出，非 JPEG 截图：

- `screenshots/stage6c-stage5-day/night/geometry/matrix.png`
- `screenshots/stage6c-world-day/night/geometry/matrix.png`
- `screenshots/stage6c-stage5-{dissolve50,particles,reassemble50,cancel}-fixed.png`
- `screenshots/stage6c-world-{dissolve50,particles,reassemble50,cancel}-fixed*.png`
- `screenshots/stage6c-world-placed-{day,night,geometry,matrix}.png`（平移 1000 m + 旋转 90°）
- `screenshots/stage6c-night-lossless.png`（前置基线）

建筑区域平均像素差：Day 0.00094、Night 0.00066、Geometry 0、Matrix 0.00006（/255）；dissolve50/reassemble50 为 0，cancel 0.00065；完全粒子态 272 像素差（均值 0.01494/255）。

## 5. Stage 6C 公共 API

- 入口：`index-world.html` → `src/main-world.js` → `createWorldShell(options)`。
- `WorldShell.createApp(container)` / `init()` / `dispose()`。
- `WorldShell.setMode(mode)`、`mode`、`worldEnvironmentMode`。
- `window.__burjWorld` / `__burjParticles` / `__burjModes` 调试对象。
- `src/world/bounds.js`：`normalizeBounds`、`transformBuildingBounds`、`aggregateBounds`、`cameraFraming`、`particleAnimationBounds`。
- `src/world/building-runtime.js`：`createBuildingRuntime(adapter, instanceId)`。
- `src/world/burj-visual-provider.js`：`createBurjVisualProvider(generator)`。
- `src/mode-controller.js`：`createLegacyEnvironmentAdapter`、`createBurjNightOverlay`、`createBurjGeometryOverlay`。

## 6. 已知技术债

- 完全粒子态 272 像素差：两个独立 WebGL 上下文的点精灵光栅化差异，动画相位已冻结；非阻塞。
- 浮点 hash wrap、Vertex/Fragment GLSL 分歧、跨 GPU/浏览器确定性、GPU timer 性能：NOT_RUN；Stage 6B.3.2 的 FAIL 记录保留，A/B/C 实验不合并。
- Context restored 未实现；Firefox/Safari/真机/Playwright/60 FPS 标准化性能：NOT_RUN。
- 单建筑限制：多建筑调度、环境仲裁、LOD、粒子预算、第二栋真实地标留待后续阶段。

## 7. 查看与比对

```powershell
git show stage6c-accepted:src/world/world-shell.js
git diff stage6c-accepted -- src/world/world-shell.js
git diff stage5-accepted stage6c-accepted --stat
```

## 8. 约束

- 本标签不可移动、删除或覆盖；后续可修改通用模块，但必须保留本标签可追溯版本并回归单建筑四模式与演出统计。
- 不得修改 `baseline/stage2-accepted/` 与 `baseline/stage5-accepted/`。
