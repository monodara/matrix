# Stage 6C 测试报告

> 日期：2026-11-29
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化与静态

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 67/67（原 65 + World Runtime 2） | PASS |
| `node tools/sync-importmap.mjs --check` | 6 入口 three@0.160.0 | PASS |
| `node --check` 新增/修改模块 | 通过 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 冻结标签 | 未变 | PASS |

## 2. 真实 Burj Generic 四模式（固定条件）

条件：Three.js r160、800×696、DPR 1、相机 (760,210,1150)→(0,330,0)、seed 20100104、quality mid、Matrix uTime=0。

| 模式 | Stage 5 calls/tris/points | World calls/tris/points | 曝光 | PNG 建筑区平均差 (/255) |
|---|---|---|---:|---:|
| Day | 27 / 752,402 / 0 | 27 / 752,402 / 0 | 0.55 | 0.00094 |
| Night | 31 / 871,670 / 0 | 31 / 871,670 / 0 | 0.55 | 0.00066 |
| Geometry | 7 / 1,182 / 0 | 7 / 1,182 / 0 | 0.30 | 0 |
| Matrix | 24 / 287,382 / 0 | 24 / 287,382 / 0 | 0.18 | 0.00006 |

HUD 区域差 0。PNG 为 `canvas.toDataURL('image/png')` 真正无损导出（800×696）。

## 3. 演出状态机

| 检查 | 实测 | 结果 |
|---|---|---|
| dissolve50 | 状态 DISINTEGRATING，PNG 差 0 | PASS |
| 完全粒子态 | 60,000 points，建筑停止提交；PNG 差 272 px / 均值 0.01494 | PASS（差异来源见 §7） |
| 重组 50% | 状态 DISINTEGRATING，PNG 差 0 | PASS |
| Cancel / INTACT | 0 points，progress≈0，PNG 差 0.00065，阴影恢复 true | PASS |
| 真实粒子驱动演出锁 | `toggle()`+`_update()` → showLock=true；`setMode` 被拒 | PASS |
| Cancel 解锁 | INTACT / 0 points / `setMode` 被接受 | PASS |
| 模式中断/重复请求 | 中断可接受、重复被拒、最终 MATRIX | PASS |
| Matrix 解构/重组 | 与 Day 共用同一演出状态机，无夜间/几何专属粒子视觉声明 | PASS |

## 4. Bounds / 相机 / 变换

| 检查 | 实测 | 结果 |
|---|---|---|
| 默认 Burj Bounds | `[-70.77,0,-50.53]…[70.77,828,78]` | PASS |
| 平移 1000 m + 旋转 90° 世界 AABB | `[949.46,0,-70.77]…[1078,828,70.77]` | PASS |
| overlayParent / 粒子 matrix 平移 | 均 `[1000,0,0]` | PASS |
| Matrix overlay 父节点 | `building-root` | PASS |
| 变换后四模式截图 | `stage6c-world-placed-day/night/geometry/matrix.png` | PASS |
| 相机 autoFit / 视锥（前置） | 四条件角点全在 NDC 内，target=几何中心 | PASS |

## 5. 环境所有权 / 生命周期 / 资源

| 检查 | 实测 | 结果 |
|---|---|---|
| 单 Renderer / 单 canvas | canvases=1，`modeController.generic=true` | PASS |
| Building Mode 与 World Env Mode | 四模式同步；Generic 控制器只经 environment 接口 | PASS |
| 溶解阴影引用计数 | 关闭后恢复 `sunShadow=true` | PASS |
| 20+20 模式/演出循环 | geometries 23→23→23、textures 7→7→7、programs 35→39→39（稳定） | PASS |
| 幂等 dispose | canvas 0、renderer null、instance.disposed=true | PASS |
| 初始化失败回滚 | 抛错捕获、canvas 0、instance 释放 | PASS |
| 事件/RAF | AppShell 单 setAnimationLoop，dispose 取消并移除监听 | PASS |
| Stage 2/3/4/5 入口 | 零 console 错误/警告，27 calls / 751,208 tris | PASS |
| Stage 1 | KNOWN_FAIL（保留） | KNOWN_FAIL |

## 6. 浏览器脚本

- `tests/stage6c-world.html`：`window.__worldContractResult`，覆盖四模式、真实演出锁、中断、资源循环、幂等 dispose、失败回滚、平移+旋转。零 console 错误/警告。
- `tests/stage6c-frustum.html`、`tests/stage6c-context.html`、`tests/stage6b4-mode-contract.html`、`tests/stage6b5-appshell.html`：前置契约脚本。

## 7. 差异说明

- 完全粒子态 PNG 272/556,800 像素不同（均值 0.01494/255，最大 137），集中在 y=360–372 的窄带；来源为两个独立 WebGL 上下文的点精灵光栅化与残余动画相位，不是几何、采样或统计差异。未为匹配而修改视觉算法。
- 阴影恢复前曾出现 cancel 后阴影缺失（mean 0.18/255）；根因为 World 阴影控制器只读取 `preset.shadow` 而 DAY 预设只有 `sunShadow`，已修复并复测为 0.00065。
- 浏览器工具截图为 JPEG，不用于严格像素比较；所有逐像素结果使用无损 PNG。

## 8. Git 提交 ID

- 前置补充：`0096df3`（`test(stage6c): fix camera autoFit target and verify prerequisites`）。
- Stage 6C 主体：`17044c5`（`feat(stage6c): integrate real Burj through single-building WorldShell`）。
- 历史：6B.4 `8381ea9`/`b28de4f`；6B.5 `b0e13eb`/`082b97d`。

## 9. NOT_RUN / 技术债

- Stage 6D 多建筑调度、Stage 6E LOD/预算、第二栋真实地标：未授权。
- 多建筑环境仲裁、建筑选择、第一人称/自由飞行：未实施。
- Firefox/Safari/真机/Playwright/60 FPS 标准化性能、无损 PNG 跨浏览器一致性：NOT_RUN。
- hash-wrap 精度、Vertex/Fragment GLSL 分歧、跨 GPU 确定性、GPU timer：技术债/NOT_RUN；6B.3.2 FAIL 保留。
- Context restored：未实现，保持现状。
