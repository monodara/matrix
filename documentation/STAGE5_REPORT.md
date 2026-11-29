# Stage 5 实现报告：四模式整合与演出

> 日期：2026-11-28
> 状态：**已实现、实测并通过人工视觉验收（2026-11-29）**
> 计划：`documentation/STAGE5_INTEGRATION_PLAN.md`

## 1. 文件清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/mode-controller.js` | 新增 | 四模式状态机、环境平滑插值、Night 窗格灯光、Geometry 技术线框覆盖层 |
| `src/main-stage5.js` | 新增 | 共享壳层 `app-shell.js` 的 Stage 5 组合：模式控制器接入、数字键切换、演出锁定 |
| `index-stage5.html` | 新增 | Stage 5 入口（1 DAY / 2 NIGHT / 3 GEOMETRY / 4 MATRIX） |
| `documentation/STAGE5_INTEGRATION_PLAN.md` | 新增 | 计划 |
| `documentation/STAGE5_REPORT.md` | 新增 | 本报告 |
| `reports/STAGE5_TEST_REPORT.md` | 新增 | 测试报告 |
| `screenshots/stage5-01..04.jpg` | 新增 | 四模式截图 |

**未修改**：Generator、Stage 2/3/4 入口、冻结标签。

## 2. 操作

| 键 | 功能 |
|---|---|
| `1` / `2` / `3` / `4` | Day / Night / Geometry / Matrix |
| `M` | 在 Matrix 与 Day 间切换 |
| `P` / `R` / `C` | 解构 / 重组 / 取消（演出期间锁定模式切换） |
| `0` / `5`–`8` / `9` | 粒子类别过滤 / 取消过滤 |
| `Shift` + `1`–`4` | 过滤尖塔 / 裙楼 / 玻璃 / 裙楼玻璃（与模式键分离） |
| 拖动 / 滚轮 | 旋转 / 缩放（四模式共享相机，切换不重置视角） |

控制台：`window.__burjModes`（模式控制器）、`window.__burjParticles`（粒子）、`window.__burjApp`。

## 3. 实现要点

### 3.1 统一模式控制器

- 在 `init()` 时保存 Day 基准（曝光、背景、环境反射、天空、阴影、幕墙可见性）。
- 四模式预设：`DAY 0.55 / 天空 / 阴影 / 幕墙可见`；`NIGHT 0.35 / 深蓝背景 / 无天空阴影`；`GEOMETRY 0.3 / 深灰背景`；`MATRIX 0.18 / 近黑 / 幕墙隐藏 + 字符流`。
- 切换用单一过渡进度（1.2 s），曝光与背景颜色平滑插值；天空/反射/阴影/幕墙在过渡中点切换。
- 中途再次切换会从当前插值状态反向，不跳变。实测 MATRIX 过渡中切回 DAY 正确恢复。

### 3.2 Night 窗格灯光

- 用 `sampleFacade(12000, {seed})` 采样幕墙面板，确定性 hash 决定亮灭（约 58% 亮）、色温（**以暖黄为主**）与亮度；夜间曝光 0.55。
- **近景修正**：窗格由 `THREE.Points` 改为贴合幕墙法线的 `InstancedMesh` 小平面（1.5 × 3.0 m，接近幕墙单元），近看是窗格、远看是灯光点，避免近距离出现大块发光方点。
- 额外生成 **11,880 段水平光带**（退台高度 + 机电层高度，沿真实截面），并在每个平台上方生成 **35,640 个三角形的暖白洗墙光带**：按 0 / 12% / 40% / 100% 四层截面做三级柔和渐变（边缘微亮 → 峰值 → 平滑衰减到 0），高度 26 m，整体透明度 0.6，贴合上下层轮廓，模拟参考图中平台发光打在外墙上的柔和效果。全部程序化生成，不修改 Generator 或共享材质。
- 单个 `THREE.Points`，Additive 混合，不修改 Generator 或共享材质。
- 夜间建筑保留微弱轮廓，窗格灯光受控、不整栋均匀发光。

### 3.3 Geometry 技术线框

- 用 `getTiers()` / `getProfileAt()` 从真实截面生成 Y 形轮廓环（每一层）、竖直棱线（每 15° 一根）、退台与裙楼水平环线；尖塔因 `getProfileAt()` 返回 null，改为从 spire 的 LatheGeometry 顶点生成水平环与纵向母线。合计约 **46,137** 条线段，线框延伸至 828 m 塔顶。
- 蓝色 `THREE.LineSegments` + 辉光叠加层，`depthTest=false`；Geometry 模式下隐藏不透明建筑主体，形成全息蓝图效果（仍为真实 3D，随相机旋转）。

### 3.4 Matrix 与粒子协调

- MATRIX 激活时复用 Stage 3 字符流；4C 的“Matrix 下直接解构”保留。
- 演出期间模式切换锁定；结束或 cancel 后恢复。
- 模式控制器只通过 matrix / particles 的公共 API 协调，不直接修改其私有资源。

## 4. 实测摘要

- 四模式环境状态按预设切换并可完整恢复 Day；相机位置不变。
- Night 覆盖层 opacity 1、Geometry 覆盖层 opacity 0（切换模式时互换），无残留。
- 演出期间按模式键无效；重组后 Matrix 仍激活。
- 20 次模式切换 + 演出循环：geometries 18→18、textures 6→6；`dispose()` 幂等无异常。
- 控制台无错误/警告；Stage 2 / 3 / 4 / 5 入口均正常启动（751,208 三角形）。

## 5. 已知限制

1. Night 窗格灯光为采样点近似，非真实窗格逐格建模；点尺寸受硬件上限约束。
2. Geometry 线框按每 2 层取环，非全楼层逐层线框（控制线段数量）。
3. 模式过渡中天空/环境反射为离散切换（不是视觉渐变），仅曝光与背景颜色插值。
4. 标准化 FPS、长时性能与多设备未测。
5. Stage 5 未实现 Night/Geometry 模式下的粒子演出专属视觉（解构沿用 Day/Matrix 流程）。

## 6. 回退

不加载 `index-stage5.html` 即回到 Stage 4；`git revert` Stage 5 提交。

## 7. 结论

Stage 5 四模式共享建筑与相机、平滑可中断切换已实现并通过人工视觉验收。

## 8. 2026-11-29 架构收敛（验收后重构，视觉行为不变）

- Stage 3/4/5 的整套应用壳（渲染器、场景、天空/PMREM、光照、场地、建筑、相机约束、OrbitControls、HUD、帧循环、dispose）抽取为 `src/app-shell.js`；三个入口仅保留阶段组合 hooks。Stage 1/2 历史入口未改动。
- 修复中断切换时覆盖层透明度跳变：`mode-controller.js` 的 Night/Geometry 透明度纳入 `snapshot()` 与 `PRESETS`，`apply()` 从当前值插值（浏览器实测 0.417 → 0.417，修复前为 0.417 → 1.0）。
- 删除 Stage 5 中已死的 `_toggleMatrix()` / `_dayVisuals` / `matrixMode`；HUD MODE 改由 `modeController.mode` 驱动，模式切换后同步更新。
- `sun.castShadow` 变化时主动设置 `shadowMap.needsUpdate`（`autoUpdate=false`）。
- 新增 `package.json`（仅脚本）、`tools/sync-importmap.mjs`、`test/project-structure.test.mjs`、`.github/workflows/ci.yml`；现有 24 项 Node 测试全部通过。

## 9. 2026-11-29 剩余缺陷修复

1. 建筑可见性改为单一所有者 `src/visibility-controller.js`：模式（Geometry 隐藏实体）与调试视图（V 键）各自持有布尔标志，最终值取逻辑与；`mode-controller.js` / `particle-system.js` 不再互相覆盖。
2. `setProgress()` 中间进度落到 `DISINTEGRATING`，消除“半溶解但 INTACT”的不可表示状态。
3. Night / Geometry 覆盖层透明度归零时 `group.visible=false`，不再提交零透明度绘制；Day 模式复测回到 27 draw calls / 752,402 三角形，与 Stage 2 基线一致。
4. 溶解材质按原材质用 `Map` 去重；过渡期背景色复用 scratch Color；HUD 统计复用缓存数组。
5. 删除 `test/` 下 3 个无关 Python 文件；新增 `.gitattributes` 统一 LF 行尾。

## 10. 2026-11-29 修复：模式键与粒子过滤键冲突

- 缺陷：按 `2` 切 Night 同时把粒子类别过滤设为 `2`（podium），按 `1` 回 Day 又设为 `1`（spire）；之后解构只剩尖塔粒子，塔身消失但看不到扩散。未切换过 Night 时不会发生。
- 修复：新增纯函数模块 `src/key-bindings.js`，裸数字 `1`–`4` 只切模式；类别过滤改用 `0`/`5`–`9`，`Shift`+`1`–`4` 过滤尖塔/裙楼/玻璃/裙楼玻璃。Stage 4 入口不受影响。
- 验证：`test/key-bindings.test.mjs`（4 项）；浏览器实测切 Night→Day→P 后 `uCategoryFilter` 保持 −1，粒子覆盖全楼。用户目视确认解构效果恢复正常（2026-11-29）。

## 11. 2026-11-29 修复：Night 灯光在解构后残留

- 缺陷：Night 窗格/光带/洗墙与 Geometry 线框是独立覆盖层，不参与溶解；建筑消失后灯光仍留在原地。
- 修复：`mode-controller.js` 新增 `setShowProgress(value)`，把模式预设的基准透明度乘以 `showVisibilityScale(progress) = 1 - progress`；Stage 5 每帧把粒子进度传入。解构时覆盖层同步淡出，重组时恢复。
- 验证：Night 下 progress 0 / 1 / 回到 0 时，窗格 opacity 分别为 1 / 0 / 1，group 可见性 true / false / true；新增 `showVisibilityScale` 单元测试与源码守卫，总计 24 项通过。用户已目视预览通过（2026-11-29）。
