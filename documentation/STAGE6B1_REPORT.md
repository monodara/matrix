# Stage 6B.1 实现报告：Matrix Effect 通用化

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-29
> 前置：Stage 6A.1 无阻塞（`documentation/STAGE6A_REVIEW_ADDENDUM.md`）。
> 授权：仅 Stage 6B.1；未实施 Dissolve / Particle / ModeController / AppShell 迁移或第二栋真实建筑。

## 1. 新增/修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/world/matrix-options.js` | 新增 | 可注入参数的纯函数解析、映射模式、高度派生 |
| `src/matrix-effect.js` | 修改 | 局部坐标映射、注入参数、建筑 root 挂载、普通/实例/嵌套几何、共享 atlas |
| `test/stage6b1-matrix-options.test.mjs` | 新增 | 4 项参数/映射测试 |
| `test/stage6a-baseline.test.mjs` | 修改 | 按锁分级放开 `matrix-effect.js` 的阶段性源码锁 |
| `documentation/STAGE6B1_REPORT.md` / `reports/STAGE6B1_TEST_REPORT.md` | 新增 | 本报告与测试报告 |
| `screenshots/stage6b1-01-stage5-matrix.jpg` / `stage6b1-02-mock-instances.jpg` | 新增 | 固定条件 Matrix 与 mock 多实例截图 |

**未修改**：Generator、冻结基线、Stage 1–5 入口、Dissolve / Particle / ModeController / AppShell。

## 2. 公共 API（向后兼容）

```js
createMatrixEffect({ scene, generator, building = null, options = {} })
```

- 旧入口继续只传 `scene/generator/options`，默认值与 Stage 3/4/5 完全一致。
- `building` 可选描述：`{ root, surfaces, height }`。
  - `root`：覆盖层父节点；世界布局/旋转由它承载。
  - `surfaces`：`[{name, geometry, matrixWorld?, instanceMatrices?}]`；`matrixWorld` 可为 `THREE.Matrix4.elements` 数组或数字数组。
  - `height`：替代 `generator.data.totalHeight`。
- 新增注入参数：`totalHeight`、`span`、`tailLength`、`columnCount`、`rowHeightMeters`、`mapping`（`azimuth`/`planar`/`uv`）、`planarWidth`、`atlas`、`deriveFromHeight`。
- `setOptions()` 同步支持新 uniform；每实例独立 uniforms / `active` / `uTime`。

## 3. 坐标与变换

- Shader 新增 `vLocalPos`、`vLocalNormal`：取 `instanceMatrix * position` 之后、`modelMatrix` 之前的值，即 Building Local。
- 字符列、亮头、行坐标、溶解阈值全部改用 Building Local；建筑平移/绕 Y 旋转后仍贴合。
- 普通 Mesh：用 `inverseBuildingMatrixWorld × mesh.matrixWorld` 把几何烘焙到 Building Local。
- InstancedMesh：用 `inverseBuildingMatrixWorld × mesh.matrixWorld × instanceMatrix` 设置实例矩阵；法线用线性部分逆转置。
- 默认映射仍为 `azimuth`；`planar`/`uv` 通过 `uMapping` 分支预留，不强制所有建筑使用周向。
- 0.25 m 外移副本在实例矩阵之前应用；非均匀实例缩放下外移距离会随实例缩放，属于当前近似，记录在已知限制。

## 4. 资源共享与所有权

- `createAtlas` 可注入；注入时不拥有 atlas，`dispose()` 不释放；未注入时模块自建并在 `dispose()` 释放。
- 每栋建筑一个 effect 实例、一个 ShaderMaterial、一组 uniforms；删除一个实例不影响另一个使用的共享 atlas（已实测）。
- 覆盖层几何副本与材质归 effect 自有；建筑几何/材质仍只读不释放。

## 5. 实测摘要

- Stage 5 固定条件 MATRIX：`calls=24`、`triangles=287,382`、`exposure=0.18`，与 Stage 6A 基线完全一致。
- 真实 Burj 复用：四模式入口回归正常（Stage 2/3/4/5 ready、751,208 三角形、零 console 错误/警告）。
- 立方体：root 平移 1000 m、绕 Y 旋转 90°，覆盖层挂在 root 下，局部顶点范围保持 `[-10.25,10.25] × [-0.25,60.25] × [-10.25,10.25]`。
- 开放式桁架 mock：4 根横梁 → 4 个覆盖层 Mesh。
- InstancedMesh mock：3 个实例 → 1 个 `InstancedMesh` 覆盖层，`count=3`。
- 两个实例共享 atlas：uAtlas 同一对象；A 更新 `uTime=0.05` 时 B 仍为 0；释放 A 后 B 仍挂在自己的 root，atlas 图像仍有效。
- 资源变化：释放 A 前 `calls=13/triangles=180`，释放后 `calls=12/triangles=168`。

## 6. 已知限制

- 未做逐像素自动截图比对；固定条件下统计一致且渲染路径等价，人工可见效果需最终验收。
- `planar`/`uv` 映射仅预留分支与参数，尚未针对真实非塔式建筑调参。
- 非均匀实例缩放下 0.25 m 外移不是恒定世界距离。
- Dissolve 仍使用世界坐标；建筑平移后的建筑/粒子/字符同步溶解属于后续阶段范围。
- Stage 1 归档入口仍为历史失败（与本阶段无关）。

## 7. 结论

Stage 6B.1 达成：Matrix Effect 支持不同高度、位置、朝向与非 Burj 几何，旧入口视觉与统计保持不变；未提前实施后续阶段。等待人工验收。
