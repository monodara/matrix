# Stage 5 接入计划：四模式整合与演出（PROPOSED — 实现中）

> 日期：2026-11-28
> 状态：用户已批准“开始”；本文记录设计，实现以源码为准。
> 依据：`AGENTS.md` §5、Stage 3/4 报告与源码审计。

## 1. 目标

- Day / Night / Geometry / Matrix 四模式共享同一建筑几何与相机；切换不重新生成建筑、不重置视角。
- 模式过渡平滑、可中断或安全结束；粒子演出与模式控制协调，不争抢材质/可见性。
- 最终交付包含清晰入口、操作说明、参数说明、已知限制与回归测试。

## 2. 设计

### 2.1 模式控制器 `src/mode-controller.js`

统一管理四个模式的视觉状态与过渡：

| 模式 | 环境 | 建筑表现 | 附加层 |
|---|---|---|---|
| DAY | 原 Stage 2 曝光 0.55、天空、环境反射、阴影 | 原材质 | 无 |
| NIGHT | 深蓝背景、低曝光、隐藏天空、无阴影 | 原材质压暗 | 程序化窗格灯光 Points |
| GEOMETRY | 深灰背景、低曝光、无天空、无阴影 | 原材质 | Y 形截面/退台技术线框 |
| MATRIX | 近黑背景、曝光 0.18、无天空/反射/阴影 | 原材质压暗 | Stage 3 字符流 |

- 使用单一 `transition` 进度 [0,1] 在模式间插值环境参数；切换中途再次切换则反向，不跳变。
- 每个模式保存自己的视觉快照（曝光、背景、天空、环境反射、阴影、幕墙可见性），切换时从快照恢复，而非硬编码。
- 覆盖层（窗格灯光 / 线框 / 字符流）通过 opacity 随过渡渐变。

### 2.2 Night 窗格灯光

- 通过 `generator.sampleFacade()` 采样幕墙面板位置，用确定性 hash 决定亮灭、亮度与色温（暖黄/冷白）。
- 单个 `THREE.Points` 绘制；不修改 Generator 或共享材质。

### 2.3 Geometry 技术线框

- 通过 `getTiers()` / `getProfileAt()` 生成 Y 形截面环、竖直棱线、退台边缘，`THREE.LineSegments` 绘制。
- 真实 3D，随相机旋转；不修改建筑几何。

### 2.4 粒子演出协调

- 演出期间锁定模式切换（沿用 4C 机制）；演出结束或 cancel 后恢复。
- Matrix 下直接解构（4C 成果）保留。

## 3. 文件

| 文件 | 类型 |
|---|---|
| `src/mode-controller.js` | 新增：模式状态机、环境插值、覆盖层管理 |
| `index-stage5.html` / `src/main-stage5.js` | 新增：Stage 5 入口与接入 |
| `documentation/STAGE5_REPORT.md` / `reports/STAGE5_TEST_REPORT.md` | 新增 |

## 4. 回退

不加载 `index-stage5.html` 即回到 Stage 4；`git revert` Stage 5 提交。

## 5. 授权

用户已批准“开始”。实现后需人工验收。
