# Stage 6A 外部审查补充报告

> 状态：Stage 6A 有条件通过；本轮为 6A.1 补充验证，仅诊断与记录，未修改 Particle System。
> 日期：2026-11-29
> 依据：外部审查反馈、`reports/STAGE6A_ADDITIONAL_TESTS.md` 实际数据。

## 1. 粒子渲染状态（诊断，不修改）

正常主循环（未停止）实测：

| 状态 | state | progress | Points.visible | uProgress | 提交 points | 提交 triangles |
|---|---|---:|---|---:|---:|---:|
| 初始 DAY | INTACT | 0 | false | 0 | 0 | 752,402 |
| 完全粒子态 | PARTICLES | 1 | true | 1 | 60,000 | 752,402 |
| 重组中途 | REASSEMBLING | 0.432 | true | 0.432 | 60,000 | 752,402 |
| Cancel 按键瞬间 | REASSEMBLING | 0.432 | true | 0.432 | 60,000 | 752,402 |
| Cancel 后下一帧 | REASSEMBLING | 0.375 | true | 0.375 | 60,000 | 752,402 |
| Cancel 完成 | INTACT | 0 | **true** | 0 | **60,000** | 752,402 |

结论：

- **不是实现缺陷**：`INTACT + progress=0` 时 vertex shader 的 `vLocal=0`，所有粒子片元被 discard，画面无粒子残留。
- **是提交开销**：`points.visible` 在演出开始后置 true，恢复 INTACT 时没有设回 false，因此仍提交 1 个 draw call 与 60,000 个点（全部被丢弃）。这与固定帧测试的观察一致，属于测试方法暴露的同一行为，不是统计偏差。
- **是否需要下一帧**：状态/进度在 `update(dt)` 中推进，Cancel 按键不会瞬间归零；从 REASSEMBLING 按 C 本就目标为 0，因此继续回落。
- **完全粒子态仍提交建筑几何**：dissolve shader 用 `discard` 剔除片元，几何仍进入渲染管线；triangles 统计不下降。
- 按反馈要求本轮**不修改 Particle System**；记录为待处理的小幅优化项，留给后续授权阶段。

## 2. 完整坐标契约

四段链：

```
Geometry Local --instanceMatrix--> Mesh Local
              --mesh.matrixWorld--> World
              --inverseBuildingMatrixWorld--> Building Local
```

通用接口：`geometryPointToBuildingLocal(local, buildingMatrixWorld, meshMatrixWorld, instanceMatrix)` 与 `geometryNormalToBuildingLocal(...)`，内部计算 `inverseBuildingMatrixWorld × mesh.matrixWorld × instanceMatrix`；非实例几何省略 `instanceMatrix`。法线用该线性部分的逆转置，不改变平移。

测试覆盖：嵌套 Group、具有局部变换的 Mesh、InstancedMesh、平移 + 绕 Y 旋转、非均匀实例矩阵、逆矩阵往返。

**首版完全禁止建筑缩放**：`normalizePlacement()` 拒绝任何 `scale !== [1,1,1]`，包括 uniform scale；不存在“均匀缩放可用”的模糊语义。

## 3. Bounds 契约

- 默认 `getBounds()` 返回的是**设计/保守边界** `[-80,0,-80]…[80,h,80]`，不是真实几何边界，也不是工程尺寸；80 是刻意留余量的设计值。
- 新增 `getBounds({precise:true})`：遍历表面几何顶点，按 `matrixWorld` 换算到 Building Local；真实 Burj（radialSegments=60）实测 `min≈[-70.67,0,-50.46]`、`max≈[70.67,828,78.00]`，与保守边界不同。
- 坐标空间：Building Local。更新时机：每次调用即时计算；有效生命周期仅限当前生成结果，`dispose()` 后几何引用失效，`getBounds()` 将回退到高度派生值或空结果。
- 首版不展开 `instanceMatrix` 的逐实例几何，精确边界仅覆盖表面顶点（留待 6B）。

## 4. 生命周期与所有权

- 同一 Generator **可以**被多个 Adapter 包装；Adapter 标记为 `ownership:'borrowed'`，不拥有 Generator。多个 Adapter 各自 `dispose()` 会重复委托同一 Generator；调用方应避免这种情况。
- 拥有型资源：Registry 的类型定义与工厂；借用型：Generator 的 root/几何/材质/纹理、共享 atlas（未来）。
- 真实独立 Generator 实测：`dispose()` 后 `getStats().generated=false`、`getSurfaceGeometries()=[]`、`sampleSurface()` 抛错；再次 `generate()` 可恢复；页面使用的 Generator 未被销毁。
- 冻结实例记录的 `disposed` 是 getter，调用 `dispose()` 后动态为 true；实例对象本身不长期持有已销毁资源。
- Registry 仅长期保留 `usedInstanceIds` 用于唯一性，**不保留实例对象**；`instanceId` 目前**不允许重复使用**。
- 工厂抛错时 Registry 移除已预留的 instanceId；下次可用同一 id 重试（已测）。

## 5. 能力声明语义

`night:false` / `wireframe:false` / `matrixMapping:null` / `spire:false` 表示**未提供通用专用数据或通用实现**，不等于“不支持该功能”，更不得据此禁用已验收的哈利法塔四模式。Stage 5 的模式控制器仍直接使用 Generator 的 Burj 专用推导；Adapter 能力只决定未来通用机制是否创建覆盖层。

区分：

- 建筑数据能力：`facade`、`structure`、`spire`（建筑自身是否提供数据）。
- 通用视觉能力：`night`、`wireframe`、`matrixMapping`（通用模块是否已有实现）。
- 建筑专用能力：Burj 的 Y 形截面/退台/尖塔，保留在 Generator 内，不进入通用引擎。

## 6. 基线测试锁分级

| 类别 | 内容 | Stage 6B 处理 |
|---|---|---|
| 永久冻结锁 | `stage2-baseline` 标签、Generator SHA-256、`baseline/stage2-accepted/` | 不得改动或削弱 |
| 阶段性源码锁 | Matrix/Dissolve/Particle/ModeController/AppShell 相对 `stage5-accepted` 零改动 | 6B 中获授权修改的模块可调整对应锁定项 |
| 行为回归测试 | 四模式截图、Day 27 calls / 752,402 三角形、演出中断/取消 | 不得削弱；视为硬回归 |

## 7. 结论

6A.1 无阻塞问题。粒子提交开销作为待优化风险记录，不修改 Particle System；坐标/Bounds/生命周期/能力合同已澄清并实现小范围修正，可进入 Stage 6B.1。
