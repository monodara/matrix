# Stage 3 补充审计与 Stage 4 兼容性核查报告

> 日期：2026-11-28
> 授权范围：**只读源码审计、测试与文档勘误**。未重写 Generator、未重构 Stage 3、未改变视觉参数、未实现 4B/4C、未引入依赖。
> 所有结论基于实际源码与浏览器实测；未运行的测试标记 NOT_RUN。
> 同时更新：`STAGE3_INTEGRATION_PLAN.md`（废弃方案标记 + As-built 引用）、`STAGE3_REPORT.md`（勘误）、`API_CONTRACT.md`（模块名勘误）。
>
> **2026-11-28 修复记录**：用户已批准 A1–A4 修复；源码已修改并重新实测通过。下文问题与证据保留历史，修复状态见 §5.1；阻塞判定已按修复后状态更新。
> **人工审查**：2026-11-28 用户对 A1–A4 修复结果审查通过（字符运动方向、模式恢复、视觉回归三项均确认）。

## 1. 实际源码审计（文件 / 行号 / 结论）

| 文件 | 行号 | 实际内容 | 与文档关系 |
|---|---|---|---|
| `src/matrix-atlas.js` | 12 | `const GLYPH_CHARS = '01'` | 报告早期称“数字/拉丁/抽象符号”，已勘误 |
| | 23–50 | `createAtlas()`：16×16 格、512×512、`bold 0.84×cellSize` monospace、`fillText`+`strokeText` | 与最终合同一致 |
| | 52–58 | `CanvasTexture`、`NearestFilter`、无 mipmap、`flipY` 保持默认 true | flipY 引发图集行序/字符朝向翻转（A6） |
| `src/matrix-effect.js` | 15–27 | `MATRIX_DEFAULTS`：`speed 20 / columnCount 112 / rowHeight 4.8 / tailLength 180 / brightness 1.5 / intensity 1.7 / color 0x39ff88 / seed 20100104 / flicker 0.18 / normalGate 0.5 / span 860` | 报告 §2.4 已一致 |
| | 29–50 | Vertex：含 `#ifdef USE_INSTANCING` 分支；输出 `vWorldPos / vNormalW / vUv` | 当前三网格非实例化，分支未触发 |
| | 87–88 | `abs(vNormalW.y) > uNormalGate` 丢弃水平面 | 退台/屋面不绘制，符合设计 |
| | 90–96 | 周向统一 `atan(vWorldPos.z, vWorldPos.x)/(2π)+0.5` | 计划中“优先 uv.x”已标记废弃 |
| | 99–104 | 列速度/相位；`headY = mod(phase - uTime*speed, uSpan)` | 亮头随 uTime 增大而**向下** |
| | 105–108 | `dist = abs(worldY - headY)`；`tailMeters = uTail*uRowHeight = 864 m` | 双向尾迹，覆盖全楼 |
| | 116 | `row = (vWorldPos.y - uTime * speed + phase) / uRowHeight` | **字符图案随 uTime 增大而向上**，与亮头相反（A1） |
| | 123 | `atlasUv = (cell + vec2(inCol, 1.0 - rowFrac)) / uAtlasGrid` | 叠加 flipY 导致字符上下翻转（A6） |
| | 142–158 | `offsetGeometry()`：`clone()` + 沿法线外移 0.25 m | 注释第 6 行仍称“借用原几何”、报告 §2.1 早期描述相同，均已勘误 |
| | 214–223 | 三块表面各建一个外移副本 Mesh，统一材质 `matrix-overlay` | 资源归模块所有 |
| | 236–241 | `setActive()`：仅 `scene.add/remove(group)` | 不重建资源 |
| | 244–247 | `update(dt)`：仅 active 时 `uTime += clamp(dt,0,0.1)` | uTime 不重置 |
| | 253–266 | `setOptions()`：更新 11 个 uniform | 实际公共 API |
| | 269–277 | `dispose()`：移除组、释放 3 个副本/材质/图集；**未把 `active` 置 false** | A4 |
| `src/main-stage3.js` | 70–73 | `matrix / matrixMode / _dayVisuals / _matrixBackground` | — |
| | 115–129 | 创建矩阵模块；**在 `init()` 中**保存 `_dayVisuals`（exposure/background/environment/sky/skyVisible/sunShadow） | 快照时机过早（A2）；未保存 facadeGroup（A3） |
| | 613–643 | `_toggleMatrix()`：切换 active；`setFacadeVisible(!matrixMode)`；Matrix 设 0.18/近黑/无反射/无天空/无阴影；Day 从 `_dayVisuals` 恢复 | 恢复的是 init 快照，不是激活前状态（A2/A3） |
| | 657–666 | `_onResize()` 调用 `matrix.resize()`（空实现） | — |
| | 695–723 | `_frame()`：`controls.update → _constrainCamera → matrix.update(dt) → render` | 与计划一致 |
| | 728–777 | `dispose()`：先 `matrix.dispose()` 再 generator | 顺序正确 |
| `index-stage3.html` | 7 / 94 / 169 | title、HUD MODE 初值 `STAGE 3 · DAY`、module `src/main-stage3.js` | 一致 |
| `documentation/API_CONTRACT.md` | 466 | 原称“Stage 3 新增资源（PROPOSED） / matrix-shader 模块” | 已勘误为实际模块名与已实现状态 |

## 2. 字符运动方向验证（不得仅凭像素数量判断）

### 2.1 数学分析（基于实际 Shader）

- 亮头（`matrix-effect.js:104`）：`headY(t) = mod(phase − t·speed, span)`，未跨 mod 时 `dheadY/dt = −speed < 0`。Three.js Y 轴向上 ⇒ **亮头向下**。
- 字符图案（`matrix-effect.js:116`）：图案行 k 的世界高度为 `y_k(t) = k·rowHeight + t·speed − phase`，`dy_k/dt = +speed > 0` ⇒ **字符图案向上**。
- 两者速度幅值相同、方向相反，**不同步**。源码注释（115 行）声称“随时间向下滚动”，与公式矛盾。

### 2.2 可复现实测（JS 逐行复刻 GLSL hash11，列 col=17）

```
speed=20, cSpeed=18.259, phase=181.977, rowHeight=4.8, span=860
t=0/1/2：
  图案行 k=100 的世界高度：298.023 → 316.282 → 334.541（Δ=+18.259/秒，向上）
  亮头高度 headY：          181.977 → 163.718 → 145.459（Δ=−18.259/秒，向下）
```

证据来源：浏览器控制台对 `uSpeed / uSpan / uRowHeight / uSeed` 的实际读取 + JS 复刻 hash 函数。截图 `stage3-audit-matrix-close.jpg` 中字符为 0/1，肉眼难以判断图案移动方向，故以公式与数值为准。

### 2.3 其他方向项

- 尾迹方向：`dist = abs(worldY − headY)`，亮头上下均有尾迹；`dirBoost`（127 行）使上方 ×1.0、下方 ×0.7，保留“上方更亮”的方向暗示。
- 速度参数符号：`speed = uSpeed * mix(0.55,1.65,colSeed)`（100 行），恒正；方向由公式中的 `−uTime*speed` 决定。
- 字符 UV：`1.0 − rowFrac` 叠加 CanvasTexture 默认 `flipY=true` ⇒ 图集行序反转（cell.y=0 采样 canvas 第 15 行）、格子内字符上下翻转。对 `0`/`1` 近似对称的字形视觉影响可忽略；若将来换非对称字符需重新核对。

## 3. 模式恢复验证（是否真实保存而非硬编码默认值）

测试：把曝光改为 **0.9**、背景改为 **0x123456**、整体隐藏幕墙、单独隐藏 `fins`，然后 Matrix → Day。

| 项 | 激活前 | Matrix 中 | 退出后 | 判定 |
|---|---|---|---|---|
| `renderer.toneMappingExposure` | 0.9 | 0.18 | **0.55** | 恢复到 init 快照，非激活前值（A2） |
| `scene.background` | `123456` | `020806` | **null** | 同上（A2） |
| `scene.environment` | 有 | 无 | 有 | PASS |
| `sky.visible` | true | false | true | PASS |
| `sunLight.castShadow` | true | false | true（且 needsUpdate） | PASS |
| `facadeGroup.visible` | **false** | false | **true** | 未保存，恢复默认（A3） |
| `fins.visible` | false | false | false | 部件未被触碰，保持原状（符合“不改部件”，但非保存/恢复机制） |
| Matrix `uTime` | 1.0（推进后） | 1.0 | 1.0（再次激活仍为 1.0） | 保留、不重置，PASS |

结论：曝光/背景确实从 `_dayVisuals` 恢复，但 `_dayVisuals` 在 `init()` 采集一次，**不是激活前采样**；幕墙整体可见性完全未保存。各部件 `visible` 未被修改，因此“预先单独隐藏”可保持，但这依赖“不触碰”而非显式保存。

## 4. 性能与生命周期测试

同设备、同分辨率 800×696、DPR 1、同相机，预热 2.5 s：

| 项 | Day | Matrix |
|---|---|---|
| HUD FPS | 32.0 | 32.0 |
| `renderer.info.render.calls` | 27 | **24** |
| `renderer.info.render.triangles` | 752,402 | **287,382** |
| `renderer.info.programs` | 11 | 17 |
| `renderer.info.memory.geometries` | 16 | 19（+3 外移副本） |
| `renderer.info.memory.textures` | 6 | 7（+图集） |
| `generator.getStats()` | 751,208 / 1,149,369 / 51,440 | 完全相同（模型统计不随可见性变化） |

**必须区分**：`getStats()` 是生成期的模型统计（不随模式变化）；`renderer.info` 是实际每帧渲染统计。Matrix 下幕墙整体隐藏，故 draw calls 与 triangles 显著下降，叠加层增加 3 个 draw call。

其他实测：

- 多角度绿色像素：front 2,921 / side 4,601 / top 4,549 / 近距离幕墙 64,743 / 尖塔 1,996 / Y 形凹槽 21,072 ⇒ 字符在各角度均存在，非屏幕贴片。
- 20 次模式切换：`geometries 16→16`、`textures 6→6`，无异常。
- `matrix.dispose()` 连续两次：无异常、幂等；但 `active` getter 仍返回 `true`（A4）。
- Stage 2 入口回归：正常启动，统计与基线一致（另见 Stage 4A 测试报告）。
- 连续实时动画：浏览器 rAF 正常推进，`update()` 仅用 uniform，无逐帧重建。

截图：`screenshots/stage3-audit-day-front.jpg`、`stage3-audit-matrix-front-t1.jpg`、`stage3-audit-matrix-front-t2.jpg`、`stage3-audit-matrix-close.jpg`、`stage3-audit-matrix-spire.jpg`（均为本次实际生成）。

## 5. 已确认问题、严重程度与最小修复建议

| 编号 | 问题 | 严重度 | 原因 / 影响 | 最小修复建议（**均需批准**） |
|---|---|---|---|---|
| A1 | 字符图案向上、亮头向下，不同步 | **中** | `matrix-effect.js:116` 的 `−uTime*speed` 使图案行世界高度递增；`:104` 的亮头递减。尾迹内字符向上流，与头部方向矛盾 | 将 `:116` 改为 `(worldY + uTime*speed + phase)/rowHeight`（会改变视觉参数，需人工确认） |
| A2 | 模式状态快照在 init() 采集而非激活前 | **中** | `main-stage3.js:121-129`；测试中 0.9/123456 被恢复成 0.55/null。用户运行期自定义视觉在切换后丢失 | 在 `_toggleMatrix()` 进入 Matrix 前重新写入 `_dayVisuals` |
| A3 | 幕墙整体可见性未保存 | 低 | `main-stage3.js:617-619` 硬编码 `setFacadeVisible(!matrixMode)`；进入前整体隐藏会丢失 | 保存 `facadeVisible = generator._facadeGroup.visible`，退出时恢复该值 |
| A4 | `dispose()` 后 `active` 仍 true | 低 | `matrix-effect.js:269-277` 未重置 `active`；状态与场景不一致 | `dispose()` 中令 `active = false` |
| A5 | 文档冲突（借用/外移、uv、模块名、图集、部件恢复） | 低 | 历史计划未随实现更新 | 已在本轮完成文档勘误；无需改代码 |
| A6 | 图集行序/字符朝向因 flipY 翻转 | 低 | `matrix-atlas.js:52` 默认 flipY + `matrix-effect.js:123` 的 `1-rowFrac`；对 0/1 视觉影响可忽略 | 若未来换非对称字形，需显式设置 `texture.flipY = false` 或去掉 `1-` |
| A7 | Matrix 下渲染统计下降（非缺陷） | 信息 | 幕墙整体隐藏所致 | 报告已区分 `getStats()` 与 `renderer.info` |

### 5.1 修复实现与验证（已批准）

| 编号 | 实际修改 | 重新实测结果 |
|---|---|---|
| A1 | `matrix-effect.js:116` 改为 `row = (vWorldPos.y + uTime * speed + phase) / uRowHeight`；图案行世界高度变为 `k·h − t·speed − phase` | JS 复刻实测：图案行 298.023 → 279.764 → 261.505（Δ=−18.259/s），亮头 181.977 → 163.718 → 145.459（Δ=−18.259/s），**同向向下** |
| A2 / A3 | `main-stage3.js` / `main-stage4.js` 的 `_toggleMatrix()` 在进入 Matrix 前重新采样 `_dayVisuals`，并新增 `facadeVisible`；退出时按保存值恢复 | 非默认曝光 0.9、背景 `123456`、幕墙整体隐藏 `false` 在 Matrix→Day 后**全部恢复为激活前值**；`fins` 单独隐藏保持 `false` |
| A4 | `matrix-effect.js` 的 `dispose()` 中增加 `active = false` | `dispose()` 后 `matrix.active === false` |

回归：`index-stage2-test.html` / `index-stage3.html` / `index-stage4.html` 均正常启动（751,208 三角形 / 1,149,369 顶点），无控制台错误。A5–A7 为文档/观察项，无需代码修复。

## 6. 未运行测试及原因（NOT_RUN）

| 项 | 原因 |
|---|---|
| Firefox / Safari、真实移动设备 | 环境仅提供 Chromium |
| WebGL 上下文丢失与恢复 | 需主动触发 GPU 重置，本环境不稳定 |
| 标准化长时 FPS / GPU 时间 | 未做预热与固定视角的正式基准；32 FPS 仅为 HUD 观察值，不作为验收指标 |
| z-fighting / 字符悬浮的人眼判定 | 已生成近距离与凹槽截图供人工审查；自动像素统计不能替代人眼 |
| 字符运动方向的肉眼确认 | 0/1 字形近似对称，难以目视；已用公式与 JS 复刻数值确认 |
| 4B / 4C 相关测试 | 未获批准，未实现 |

## 7. Stage 4 接口兼容性（As-built Contract）

**公共 API**（仅这些可供 Stage 4 使用）：`group`、`active`、`setActive(next)`、`update(dt)`、`resize()`、`setOptions(patch)`、`dispose()`。私有资源（uniforms 对象、ownedGeometries、material、atlas）不得被 Stage 4 直接访问或修改。

**资源所有权**：外移几何副本、ShaderMaterial、CanvasTexture 归矩阵模块；建筑 geometry / instanceMatrix / aFacade / 材质归 Generator。Stage 4 的粒子目标应使用**原始表面坐标**，不得复用 Matrix 的外移 0.25 m 坐标，否则粒子会悬浮在建筑外。

**Matrix 模式下可见构件**：tower / spire / podium 的外移叠加网格；**幕墙整体隐藏**（glass / podiumGlass / louvres / fins / trim 均不可见）。Stage 4 解构时，若粒子类别来自这些被隐藏的幕墙构件，必须继续保持不可见，**不得因解构而无故变成可见粒子**；这是 4B/4C 的明确约束。

**类别协调**：粒子系统九类中 3–6（glass/podiumGlass/louvre/fin）在 Matrix 下无对应可见建筑；Matrix 模式中应只显示 0/1/2 类粒子或明确标注其为“隐藏构件的粒子”。

**Dissolve 接入（4C）**：需在 Matrix 的自定义 fragment shader 注入与建筑相同的 `aRelease / uDissolve` 判定；不可通过修改建筑的共享材质实现。当前 Matrix Shader 无 tonemapping，可与压暗曝光共存。

**动画时间**：`uTime` 仅在 `active` 时推进且不重置。Stage 4 需要暂停/继续/恢复时，应通过控制是否调用 `matrix.update(dt)` 实现，不得直接写 `uTime`。

**Stage 4 不得直接修改 Matrix 私有资源**：`setOptions()` 是唯一合法调参入口。

## 8. 是否阻塞后续阶段

| 阶段 | 判定 | 理由 |
|---|---|---|
| Stage 4A | **不阻塞** | 已完成并实测；粒子引擎独立于 Matrix 字符方向 |
| Stage 4B | **不阻塞**（A1 已修复） | 字符与亮头同向向下，Dissolve 释放边界可与字符流同步 |
| Stage 4C | **条件已满足**（A1 / A2 / A3 已修复） | Matrix 下直接解构前的状态保存可靠、字符与亮头同步；仍需人工视觉确认 |

**4C 最终目标重申**：Matrix 模式下直接解构与重组；退出 Matrix 再解构只能作为临时回退，不得作为最终视觉方案。

## 9. 本次交付与停止状态

- 已更新：`STAGE3_INTEGRATION_PLAN.md`、`STAGE3_REPORT.md`、`API_CONTRACT.md`（勘误）；本报告为新增。
- 未修改任何源码、未改变视觉参数、未实现 4B/4C。
- A1–A4 的最小修复建议**等待人工批准**；本报告不构成修复授权。
- 停止，等待人工审查。
