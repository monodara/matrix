# Stage 3 接入计划：Matrix 表面字符流（PROPOSED）

> 状态：**核心已实现、实测并人工验收通过（2026-11-28）**。方案与接口核对见下文；实现细节、实测结果与未实现项见 `documentation/STAGE3_REPORT.md`。
> 编写日期：2026-11-28
> 依据：`documentation/API_CONTRACT.md`、`documentation/PROJECT_ARCHITECTURE.md`、`documentation/STAGE2_BASELINE_REPORT.md` 与实际源码审计（2026-11-28 运行时核对）。
> 实现范围：tower / spire / podium 三块真实表面的叠加字符流已实现；**幕墙玻璃叠加**与**退台相位重置**属于可选增强，本阶段未实现。

## 1. 目标与非目标

### 目标

- 在哈利法塔**真实三维外表面**上呈现《Matrix》风格纵向字符流：字符随建筑表面移动，摄像机旋转时保持空间一致，不是全屏数字雨。
- 字符流有速度、相位、长度、亮度差异；亮头与渐暗尾迹；受控随机闪烁。
- 保留建筑轮廓、幕墙分格、深度遮挡与材质层次；可关闭效果并完全恢复 Stage 2 外观。
- 为 Stage 4 的表面采样与颜色映射预留边界。

### 非目标（本阶段不做）

- 不实现粒子解构/重组（Stage 4）。
- 不新增 Night / Geometry 模式的完整视觉（Stage 5）。
- 不修改 `baseline/stage2-accepted/`（git 标签 `stage2-baseline`）或重写已验收的 Generator。
- 不引入新的第三方依赖；字符图集由 Canvas 2D 程序化绘制。

## 2. 已核对的可复用接口

以下均来自 `src/burj-generator-stage2-final.js`，并已在 2026-11-28 运行时验证：

| 接口/数据 | 核对结果 | 本阶段用途 |
|---|---|---|
| `getSurfaceGeometries()` | `[tower, spire, podium]`；tower/podium 含 `position, normal, uv, color, aFloor`，spire 含 `position, uv, normal` | **【已废弃】**直接借用原 geometry；**最终实现**为沿法线外移 0.25 m 的模块自有副本（见 §8 与审计报告） |
| tower 的 `uv` | `u = i / N`（周向 0–1），`v = y / floorHeight`（楼层单位）；见 `_buildTower`，`src/burj-generator-stage2-final.js:910-912` | **【已废弃】**作为周向/纵向映射；运行时实测 `uv.x ∈ [-5.39, 5.39]`，不可靠，最终统一用世界坐标 atan2 |
| `aFloor` | 楼层号；−1 塔冠，−2 裙楼 | 可选的按楼层断点/跳变 |
| `getTiers()` / `getSetbackSchedule()` | tier 含 `ringYs` 拷贝；退台计划 27 条，floor 20 → 157 | 退台断点感知（第二阶段增强） |
| `sampleSurface(count, seed)` | 已修复（FIXED）；返回 positions/normals/surfaceIds/count；首次调用构建约 40 MB 面积表 | Stage 4 接入边界；本阶段不高频调用 |
| `getFacadeMeshes()` | `glass / podiumGlass / louvres / fins / trim` 均存在 | 可选的幕墙玻璃叠加层 |
| 幕墙实例属性 | `instanceMatrix`（每个 InstancedMesh 自有）、几何属性 `aFacade(vec4)`：`x=floor, y=周向 0–1, z=y/828, w=style`；见 API_CONTRACT §4.5 | 第二阶段把字符流扩展到幕墙玻璃；只读引用，禁止 dispose |
| 共享材质 | `glass` 与 `podiumGlass` 共用 `facadeGlass`；`fins` 与 `trim` 共用 `facadeMetal` | 叠加层不得修改或释放这些材质 |
| `setFacadeVisible()` | 整体/部件开关独立；整体 `true` 不恢复被单独关闭的部件 | 模式切换时的可见性协调约束 |

## 3. 技术方案（选定）

### 3.1 叠加层而非改写材质

新增独立模块 `src/matrix-effect.js`，创建**叠加网格组**：

- 对 `tower / spire / podium`：新建 `THREE.Mesh`，**【已废弃】**直接引用原 geometry；**最终实现**为 `offsetGeometry()` 沿法线外移 0.25 m 的副本，归矩阵模块所有并在 `dispose()` 释放。使用模块自有 `ShaderMaterial`。
- 对幕墙玻璃（第二阶段增强）：新建 `THREE.InstancedMesh`，引用同一 geometry 与 `instanceMatrix`（共享引用，只读），使用同一类叠加材质，通过 `aFacade` 属性定位字符。
- 叠加材质：`transparent: true`、`depthWrite: false`、`depthTest: true`、`blending: AdditiveBlending`、`polygonOffset: true`（`polygonOffsetFactor/Units` 取小负值以抑制 z-fighting）。
- 原建筑材质、几何、实例矩阵**完全不修改**；关闭 Matrix 模式时只需从 scene 移除叠加组，Stage 2 外观与交互立即恢复。

选择叠加层的理由：接入点最小、回退最干净、不触碰已验收 Generator 与共享材质；代价是额外的透明绘制与三角形开销，需在实测中评估（§7）。

### 3.2 坐标映射

- **纵向**：使用 `worldPosition.y`（米制）作为字符流的连续纵向坐标。这样 tower / spire / podium 共用一套映射，不依赖各表面不同的 `uv.v` 语义。
- **周向**：**【已废弃】**优先 `uv.x`、回退 atan2；**最终实现**为三块表面统一使用 `atan2(worldPosition.z, worldPosition.x) / (2π) + 0.5`，不依赖任何表面的 uv 语义。
- **列索引**：`col = floor(azimuth × columnCount)`；每列用确定性 hash(seed, col) 生成速度、相位、长度、亮度与字形偏移。
- **字符行**：**【已废弃】**`row = floor((worldY - time × speed × colSpeed + phase[col]) / rowHeightMeters)`；**最终实现**（`matrix-effect.js:116`，2026-11-28 A1 修复后）为 `float row = (vWorldPos.y + uTime * speed + phase) / uRowHeight;`，`rowIndex = floor(row)`、`rowFrac = fract(row)`，无单独的 `colSpeed` 乘子（列速度已并入 `speed`）。修复前为 `-uTime * speed`，导致图案向上、与亮头相反；详见 `STAGE3_AUDIT_REPORT.md`。
- **断点处理**：用 `abs(normal.y) < 0.5` 屏蔽水平平台/退台面；退台处的纵向连续性通过 `getSetbackSchedule()` 提供的高度列表（uniform 数组或 1D 纹理）让列相位在退台处重置（第二阶段增强）。初始版本允许连续穿越退台，但不得出现字符漂浮在建筑外。
- **背面**：`FrontSide` 渲染 + 深度测试；不绘制背面字符，避免穿透。

### 3.3 程序化字符图集

新增 `src/matrix-atlas.js`：

- 用 `document.createElement('canvas')` 绘制 16×16 或 16×32 网格，内容为数字、拉丁字符与自绘抽象符号；字体使用系统 monospace，**不加载外部字体或图片**。
- 生成一次 `CanvasTexture`，`NearestFilter`、`generateMipmaps=false`，作为 uniform 传给所有叠加材质；`dispose()` 时只释放该纹理。
- 同一 seed 产生同一图集，避免逐帧重建。

### 3.4 配置与 uniform

矩阵模块接受配置对象（默认值集中定义）：

| 参数 | 含义 |
|---|---|
| `speed` | 纵向流速（m/s） |
| `density` / `columnCount` | 列密度 |
| `charScale` / `rowHeightMeters` | 字符尺度 |
| `brightness` / `intensity` | 亮度与整体强度 |
| `color` | 主色（默认绿色，可调） |
| `seed` | 确定性随机种子 |
| `tailLength` / `flicker` | 尾迹长度与闪烁强度 |
| `bloom` | 可选 bloom 强度，必须允许关闭 |

时间仅通过 `uTime` uniform 驱动；`update(dt)` 累加时间，不逐帧创建数组、几何、材质或纹理。

### 3.5 模式接入

为避免修改已验收的 Stage 2 入口，新增：

- `index-stage3.html`：复制 `index-stage2-test.html`（importmap、HUD、错误提示保持一致），模块脚本改为 `./src/main-stage3.js`。
- `src/main-stage3.js`：复制 `src/main-stage2-test.js`，仅增加：
  1. `import { createMatrixEffect } from './matrix-atlas.js' / './matrix-effect.js'`；
  2. `App.init()` 中创建矩阵模块但不默认激活；
  3. 按键 `M` 切换 Matrix / Day，调用 `matrix.setActive(bool)`，HUD MODE 同步；
  4. `App.update()` 中调用 `matrix.update(dt)`（仅激活时执行）；
  5. `App.dispose()` 中调用 `matrix.dispose()`。

Stage 2 入口（`index-stage2-test.html` / `src/main-stage2-test.js`）**保持不变**，作为 Day 回归基线。

## 4. 文件变更清单（全部为新增，除计划文档外无既有文件改动）

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/matrix-atlas.js` | 新增 | 程序化字符图集，生命周期 `createAtlas(seed) / dispose()` |
| `src/matrix-effect.js` | 新增 | 叠加网格、Shader、uniform、模式切换与资源释放 |
| `index-stage3.html` | 新增 | Stage 3 入口 |
| `src/main-stage3.js` | 新增 | Stage 2 主程序的 Stage 3 副本，仅加模式接入 |
| `documentation/STAGE3_INTEGRATION_PLAN.md` | 新增 | 本计划 |
| `src/burj-generator-stage2-final.js` | **不改** | 冻结生成器 |
| `index-stage2-test.html` / `src/main-stage2-test.js` | **不改** | Day 回归入口 |

## 5. 资源所有权与生命周期

| 资源 | 所有者 | 释放时机 |
|---|---|---|
| 字符图集 `CanvasTexture` | matrix 模块 | `matrix.dispose()` |
| 叠加 `ShaderMaterial` | matrix 模块 | `matrix.dispose()` |
| 叠加 `Mesh` / `InstancedMesh` 对象 | matrix 模块 | `matrix.dispose()` 时从 scene 移除 |
| 建筑 geometry | Generator | **【已废弃】**仅借用；**最终实现**：矩阵模块持有沿法线外移 0.25 m 的副本并在 `dispose()` 释放，原 geometry 只读且绝不 dispose |
| `instanceMatrix` / `aFacade` | Generator | 只读引用；**不得修改或 dispose** |
| 原建筑材质（含共享材质） | Generator / App | 不触碰 |

多次 `setActive(true/false)` 不重建几何或纹理；`dispose()` 幂等，且不得使 Stage 2 资源数量减少。

## 6. 回退方法

1. 不加载 `index-stage3.html`；Stage 2 入口保持原样，即回到已验收状态。
2. 撤销 Stage 3 提交：`git revert <stage3-commit>`（不改写历史、不触碰标签）。
3. 极端情况下比对/回退到冻结标签 `stage2-baseline`（`bfdb2d3`），但会同时丢失 Stage 2.1 热修复，需谨慎。

## 7. 测试计划（实现后逐项执行并记录 PASS / FAIL / NOT_RUN）

| 类别 | 检查 |
|---|---|
| 语法 | `node --check` 覆盖全部新增 JS；HTML importmap 指向 Three 0.160.0 |
| 浏览器启动 | `index-stage3.html` 与 `index-stage2-test.html` 均能加载；Canvas 尺寸有效；无未处理异常 |
| Shader | 控制台无 `THREE.WebGLProgram: Shader Error`；无纹理加载失败 |
| 空间一致性 | 至少 3 个相机角度 × 2 个时间点截图，字符随表面移动、无屏幕贴片感 |
| 遮挡与深度 | 旋转到背面/近距离/退台处，无字符穿透、无 z-fighting、透明排序可接受 |
| 模式回归 | Matrix → Day 后恢复 Stage 2 材质与可见性；反复切换 10 次无异常 |
| API 兼容 | `getStats()` 与 Stage 2 完全一致；`getSurfaceGeometries()` 等 getter 返回值未被污染 |
| 生命周期 | 多次切换与 `dispose()` 后，Generator 的 geometry/texture/program 数量不减少；模块自身资源归零 |
| 性能 | 同设备同视角对比 Day 与 Matrix 的 FPS、draw calls、triangles；记录 DPR/分辨率/预热时间，明显退化时优化或请求批准 |
| 截图留档 | Day 基线、Matrix 多角度与两时间点截图保存至 `screenshots/`，由用户人工验收 |

## 8. 授权与实现状态

- 用户于 2026-11-28 明确批准“开始”Stage 3 实现。
- 已按计划新增 `src/matrix-atlas.js`、`src/matrix-effect.js`、`index-stage3.html`、`src/main-stage3.js`；未修改 Generator、Stage 2 入口或冻结标签。
- 实测结论与已知限制见 `documentation/STAGE3_REPORT.md`；视觉最终效果仍需用户人工验收。
- **实现调整（用户反馈驱动）**：
  1. Matrix 模式隐藏整个幕墙 Group（`setFacadeVisible(false)`），Day 下恢复；原计划“Matrix 保留幕墙分格”不再成立。
  2. Matrix 模式压暗环境：曝光 0.55→0.18、隐藏天空、背景近黑、移除环境反射，并关闭 `sunLight.castShadow`（黑夜无投影）；字符 Shader 不含 tonemapping，因此不受压暗影响。
  3. 叠加几何沿法线外移 0.25 m（模块自有副本），避免字符与墙体共面导致“部分嵌入、部分在外”。
  4. 字符图集只保留 `0` 和 `1` 两个字形；尾迹改为以头部为中心的双向延伸（864 m，超过全楼高）、列数 112，让字符覆盖整栋楼且不断档；字符行坐标加入时间项。**【勘误 + 修复】**原 `-uTime × speed` 使图案向上、与亮头相反（A1）；2026-11-28 已改为 `+uTime × speed`，图案与亮头同向向下，详见 `documentation/STAGE3_AUDIT_REPORT.md`。
  Day 模式全部恢复（含阴影重绘），逐像素与基线一致。

## 9. 最终实现合同（As-built Contract）

原始设计（§2–§7）保留作历史；**以源码为准的最终合同**见 `documentation/STAGE3_AUDIT_REPORT.md` 的 “As-built Contract” 章节，要点：

- 模块：`src/matrix-atlas.js`（`createAtlas`）、`src/matrix-effect.js`（`createMatrixEffect`）；不再存在计划中的 `matrix-shader.js`。
- 几何：三块外移 0.25 m 的模块自有副本；原几何只读、不 dispose。
- 周向：统一 `atan2(worldZ, worldX)`；tower `uv.x` 实测 [-5.39, 5.39] 不可用。
- 尾迹：以 headY 为中心的双向 `abs(worldY - headY)`，864 m；`dirBoost` 使上方更亮。
- 行坐标：`(worldY + uTime * speed + phase) / rowHeight`（**2026-11-28 A1 修复后**图案与亮头同向向下；修复前为 `-uTime * speed`，方向相反）。
- 图集：16×16、只有 `0`/`1`；CanvasTexture flipY 导致图集行序与字符朝向翻转，对 `0`/`1` 视觉影响可忽略。
- 模式：隐藏整个幕墙 Group；曝光 0.18、近黑背景、无环境反射/天空/阴影；Day 恢复使用 `init()` 时保存的快照。
