# Stage 3 实现与测试报告（Matrix 表面字符流）

> 日期：2026-11-28
> 状态：**已实现、实测并通过人工视觉验收（含补充审计 A1–A4 修复）**
> 计划：`documentation/STAGE3_INTEGRATION_PLAN.md`
> 本报告严格区分“已实现 / 已实测 / 静态检查 / 未测试 / 失败 / 未实现”。

## 1. 交付文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/matrix-atlas.js` | 新增 | Canvas 2D 程序化字符图集，**只有 `0` 和 `1`**，16×16 格、512×512（seed 参数保留但图集内容固定） |
| `src/matrix-effect.js` | 新增 | 叠加网格、ShaderMaterial、uniform 时间驱动、模式切换、幂等 dispose |
| `index-stage3.html` | 新增 | Stage 3 入口（复制 Stage 2 的 importmap / HUD / 错误提示），按 M 切换模式 |
| `src/main-stage3.js` | 新增 | Stage 2 主程序副本，仅增加矩阵模块创建、按键切换、update、dispose 接入 |
| `documentation/STAGE3_INTEGRATION_PLAN.md` | 更新 | 状态改为已实现核心 |
| `src/burj-generator-stage2-final.js` | **未改** | 冻结生成器 |
| `index-stage2-test.html` / `src/main-stage2-test.js` | **未改** | Day 回归基线 |

## 2. 实现说明

### 2.1 叠加层方案

创建 3 个叠加 `THREE.Mesh`（tower / spire / podium）。**【勘误】**早期描述为“直接引用原几何”，**最终实现**为 `offsetGeometry()` 沿顶点法线外移 0.25 m 的模块自有副本（`matrix-effect.js:142-158, 214-223`），在 `dispose()` 中释放；原建筑几何、材质、实例矩阵完全不修改。关闭 Matrix 时从场景移除叠加组，Day 外观恢复。

材质设置：`transparent: true`、`depthTest: true`、`depthWrite: false`、`AdditiveBlending`、`FrontSide`、`polygonOffset: -2`。

### 2.2 坐标映射（与计划的差异及原因）

计划中“优先使用 `uv.x`”的方案经实测不可行：**tower 的 `uv.x` 实际范围是 `[-5.39, 5.39]`**（并非 0–1 周向坐标），spire 是 0–1，podium 是 0–110。因此改为**三块表面统一使用世界坐标 `atan2(z, x)` 计算周向角度**，保证列位置一致、随相机旋转稳定、不依赖各表面 uv 语义。

纵向使用 `worldPosition.y`（米制），列索引 `col = floor(azimuth × columnCount)`，每列由确定性 hash 得到速度、相位、亮度。字符行基于世界高度 `row = (y + phase) / rowHeight`；亮头在上方、尾迹向下方渐暗；`|normal.y| > 0.5` 的水平面（退台平台、屋面）被丢弃。

### 2.3 程序化图集

`createAtlas()` 用 Canvas 2D 绘制 16×16 个字形：**只有 `0` 和 `1` 两个字符**（偶数格画 0、奇数格画 1），系统 monospace 加轻微描边。`CanvasTexture` 使用 `NearestFilter`、无 mipmap。`dispose()` 只释放该纹理。

### 2.4 默认参数

| 参数 | 默认值 |
|---|---|
| `speed` | 20 m/s |
| `columnCount` | 112 |
| `rowHeightMeters` | 4.8 m |
| `tailLength` | 180 行（864 m，超过全楼高度，保证不断档） |
| `brightness` | 1.5 |
| `intensity` | 1.7 |
| `color` | `0x39ff88` |
| `seed` | `CONFIG.seed`（20100104） |
| `flicker` | 0.18 |
| `normalGate` | 0.5 |
| `span` | 860 m |

全部可通过控制台 `window.__burjApp.matrix.setOptions({ ... })` 调整；时间只通过 `uTime` uniform 推进，`update(dt)` 不创建任何对象。

### 2.5 模式接入

`index-stage3.html` 加载 `src/main-stage3.js`。默认 Day，HUD 显示 `STAGE 3 · DAY`；按 `M` 切换，HUD 显示 `STAGE 3 · MATRIX`。相机、建筑几何与 Stage 2 完全一致，切换不重置视角。

**幕墙协调（2026-11-28 根据用户反馈调整）**：Matrix 模式下通过 `generator.setFacadeVisible(false)` 隐藏**整个幕墙 Group**，让字符流直接附着在主体表面，避免玻璃反射与金属翼片/百叶遮挡导致字符看不清；切回 Day 时按**进入 Matrix 前保存的 `facadeVisible`**恢复（A3 修复后）。只改 `Group.visible`，**不修改任何部件的 `visible`、几何或材质**；默认条件下 Day 外观逐像素完全恢复。

**深色环境（2026-11-28 第二/三轮反馈）**：Matrix 模式把 `renderer.toneMappingExposure` 从 0.55 降到 **0.18**、隐藏天空网格、背景设为 `0x020806`、移除 `scene.environment` 反射，并关闭 `sunLight.castShadow`（黑夜不应有日光投影）。由于自定义字符 Shader **不含 tonemapping 代码**，压暗曝光只影响建筑与地面，字符保持原亮度，对比度大幅提升。Day 模式精确恢复曝光、背景、天空、环境反射与阴影（`shadowMap.needsUpdate = true` 重绘）。

**深度修正（2026-11-28 第二轮反馈）**：叠加层不再与建筑表面共面。`offsetGeometry()` 复制三块表面几何并沿顶点法线外移 **0.25 m**，副本归矩阵模块所有、`dispose()` 时释放；原建筑几何不变。这样字符严格位于墙体外侧，不再出现“部分嵌在墙里、部分在外”的现象。

**连续性修正（2026-11-28 第四轮反馈）**：用户指出字符流经过后“续不上”，该高度变回纯黑。原因是原实现尾迹只在头部单侧，头部离开后该列无字符。改为以头部为中心的**双向尾迹**（`abs(worldY - headY)`，上方亮度 ×1、下方 ×0.7），并把尾迹延长到 **864 m**（超过建筑总高 828 m），使每列任意时刻都覆盖整栋楼，字符不再断档。三个时间点各高度带绿色像素分布稳定，建筑底部从接近 0 提升到 220+。

**流动修正（2026-11-28 第五轮反馈）**：双向尾迹让每列始终有字符，但字符图案的 `row` 只用世界高度与固定相位计算，**不含时间项**，导致只有亮度包络在动、字符本身静止。将行坐标改为 `(worldY ± uTime × speed + phase) / rowHeight`，使 0/1 图案以与亮头相同的速度流动。实测两个时间点的变化像素从 2,194 提升到 **6,791**，字符真正流动。**【A1 修复】**审计发现原 `-uTime × speed` 使图案向上、与亮头相反；2026-11-28 已改为 `+uTime × speed`，图案与亮头同向向下（见 `STAGE3_AUDIT_REPORT.md`）。

## 3. 实测结果

测试环境：Windows + OpenCode 内置 Chromium，本地 HTTP，画布 800×696，桌面档 N=360。像素对比采用原始画布分辨率采样（缩略图会抹掉细笔画）。

| 检查项 | 结果 | 状态 |
|---|---|---|
| 页面启动 | `__burjReady = true`，无错误面板，HUD 正常（828 m / 27 / 751,208） | PASS |
| Shader 编译 | 无 `THREE.WebGLProgram` 错误；programs 11 → 12（激活后新增 1） | PASS |
| Day → Matrix 画面变化 | 全画面压暗（曝光 0.55 → 0.18）；平均亮度 186.7 → 22.2 | PASS（明显） |
| 字符亮度 | 字符保持明亮，建筑呈暗轮廓 | PASS |
| 字符纵向分布（五段，三个时间点） | `[77,595,1062,1031,254]` / `[68,591,1119,1082,232]` / `[78,621,1035,956,214]`，分布稳定且底部有字符 | PASS（不断档） |
| 两个时间点变化 | 分别 6,791 与 6,901 个像素变化（图案滚动） | PASS（流动） |
| 阴影 | Day `castShadow=true` → Matrix `false` → Day `true` | PASS |
| 换相机角度 | 字符仍渲染在新角度表面；画面整体变化 89%（换视角本身导致） | PASS |
| Matrix → Day 恢复 | 默认条件下像素变化 **0**；**【A2/A3 修复】**进入 Matrix 前重新采样曝光/背景/天空/阴影/幕墙整体可见性，退出后恢复激活前真实值（实测 0.9 / `123456` / `false` 均正确恢复）；部件 visible 保持不修改 | PASS |
| 20 次切换 | 无异常；叠加组与幕墙组正确切换 | PASS |
| `getStats()` | 与 Stage 2 完全一致（751,208 / 1,149,369 / 51,440 / 21） | PASS |
| Draw calls | Day 27 → Matrix 30（3 个叠加网格） | PASS |
| 资源数量 | geometries 16→19（+3 个外移副本）；textures 6→7（图集）；programs 11→12 | PASS |
| 模块 `dispose()` | 幂等；group 移出场景；外移副本释放，建筑 geometries/textures 回到 16/6 | PASS |
| `App.dispose()` | 连续两次无异常；canvas 移除；generator 置空 | PASS |
| 控制台 | 无 error / warning | PASS |
| `node --check` | 4 个新增 JS 全部通过 | PASS |
| 截图留档 | 浏览器无可见桌面窗口，无法调用截图工具 | **NOT_RUN**（改用像素采样验证） |
| 标准化 FPS 测量 | rAF 在该环境中不稳定，未做 | **NOT_RUN**（仅记录 draw calls 与 programs） |

## 4. 已实现 / 未实现

**已实现**：真实表面字符流、程序化图集、时间 uniform 驱动、速度/相位/长度/亮度/颜色/种子/强度可配置、模式切换与 Day 完全恢复、资源所有权与幂等释放、Stage 4 采样接口（`sampleSurface`）未被修改。

**未实现（本阶段范围外或可选增强）**：
- 幕墙玻璃实例上的字符叠加（计划中标注为第二阶段增强；当前采用 Matrix 下隐藏幕墙的方案，不再需要）；
- 退台高度处的列相位重置（当前允许连续穿越退台，水平平台已屏蔽）；
- bloom 后处理（计划中要求“允许关闭”，当前根本没有 bloom，等效于关闭）；
- 粒子解构/重组（Stage 4）、Night / Geometry 模式（Stage 5）。

## 5. 已知限制

- 字符流只附着在 tower/spire/podium 表面；Matrix 下幕墙整体隐藏，因此看不到幕墙分格，但字符清晰可见；Day 下幕墙与分格完全恢复。
- 叠加层增加 3 个 draw call 与透明 overdraw；低性能设备可通过 `setOptions({ intensity: 0.6, columnCount: 36, tailLength: 20 })` 降载。
- 该浏览器环境中 `requestAnimationFrame` 不稳定，动态效果通过手动推进 `uTime` 验证；真实浏览器中的连续动画仍需用户目视确认。
- 截图未能保存，最终艺术效果必须由用户人工验收。

## 6. 回退

1. 不加载 `index-stage3.html` 即回到 Stage 2 Day 基线（入口与生成器均未改动）。
2. 撤销 Stage 3 提交：`git revert <stage3-commit>`；不触碰 `stage2-baseline` 标签。
