# Stage 6B.2 实现报告：Dissolve 通用化

> 状态：已实现并实测，等待人工验收。
> 日期：2026-11-29
> 前置：Stage 6A.1（`2f50399`）、Stage 6B.1（`9a9e73b`）已独立提交并通过审查；前置契约修正已单独提交（`12d61e8`）。
> 授权：仅 Stage 6B.2；未实施 Stage 6B.3、ModeController/AppShell/WorldShell 或第二栋真实建筑。
> 本阶段提交：`f7062b7`；前置契约修正提交 `12d61e8`；此前 6A.1 / 6B.1 分别为 `2f50399` / `9a9e73b`。

## 1. 修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/world/dissolve-options.js` | 新增 | 纯函数溶解阈值契约：默认参数、seed、baseY、归一化高度、CPU 噪声与阈值 |
| `src/dissolve-material.js` | 修改 | Building Local 溶解注入；普通/实例/嵌套网格；每实例 uniforms；共享阈值接口；阴影令牌 |
| `src/matrix-effect.js` | 修改 | 使用同一 `s4b_release_ex` 与 dissolve 配置，保证字符与建筑同步 |
| `test/stage6b2-dissolve-options.test.mjs` | 新增 | 5 项阈值契约测试 |
| `test/project-structure.test.mjs` / `test/stage6a-baseline.test.mjs` | 修改 | 按锁分级放开 dissolve-material 阶段性锁 |
| `documentation/STAGE6B2_REPORT.md` / `reports/STAGE6B2_TEST_REPORT.md` | 新增 | 本报告与测试报告 |
| `screenshots/stage6b2-00-frontfix-matrix.jpg`、`stage6b2-01-burj-dissolve-50.jpg`、`stage6b2-02-dual-dissolve.jpg`、`stage6b2-03-matrix-sync.jpg` | 新增 | 前置视觉核对与固定条件回归截图 |

**未修改**：Generator、冻结基线、Stage 1–5 入口、Particle System、ModeController、AppShell。

## 2. 公共 API

- `resolveDissolveOptions(options, source)`、`DISSOLVE_DEFAULTS`、`dissolveSeedOffset(seed)`、`normalizeHeight(localY, baseY, height)`、`releaseThreshold(localPos, optionsOrHeight)`（兼容旧签名）。
- `hash31` / `noise3D` 从 `dissolve-material.js` 重导出，保持旧调用可用。
- `createDissolveController({ generator, building = null, renderer, options = {} })`：
  - `building = { root, height, baseY, dissolve? }`
  - `options = { height, baseY, seed, noiseScale, heightWeight, noiseWeight, legacyShadow, shadowController }`
  - 返回：`applied`、`config`、`getUniforms()`、`getThresholdDescriptor()`、`setDissolve(v)`、`beginShadowless()`、`endShadowless()`、`reset()`、`dispose()`（幂等）。
- `NOISE_GLSL` 提供 `s4b_release_ex(...)` 与兼容旧版 `s4b_release(vec3,height)`。

## 3. 统一阈值契约

```
normalizedHeight = (localY - baseY) / height     // height<=0 / 非法值回退 828，结果钳制 [0,1]
n = noise3D((x + off)*scale, (y - baseY + off*0.7)*scale, (z - off*0.3)*scale)
off = (seed % 997) * 0.007                       // seed=0 时完全等同旧版
release = clamp((1 - normalizedHeight)*0.75 + n*0.25, 0, 1)
```

- CPU（`releaseThreshold`）与 GLSL（`s4b_release_ex`）使用同一公式、噪声、seed 偏移与权重。
- 建筑平移/绕 Y 旋转不改变 Building Local 阈值；建筑整体缩放不支持。
- `Matrix Effect` 通过同一 GLSL 函数与 dissolve 配置计算字符溶解，和建筑材质使用同一 `uDissolve`。

## 4. 坐标链与变换

- 注入顶点：`vS4bLocal = uS4bRelative * instanceMatrix * transformed`（实例）或 `uS4bRelative * transformed`（普通网格）。
- `uS4bRelative = inverse(buildingRoot.matrixWorld) * mesh.matrixWorld`，支持嵌套 Group 与带局部变换的 Mesh；旧入口 root 为单位变换时等价于原世界坐标。
- 法线不被溶解阈值使用；法线变换规则仍按 6A.1 契约由效果层负责。
- 建筑整体缩放被 `normalizePlacement` 拒绝。

## 5. 资源与状态所有权

- 每个 Dissolve Controller 独立持有 `uDissolve` 与阈值 uniforms；共享材质按 `(material.uuid, relativeMatrix)` 去重克隆；原材质引用保存、`reset()/dispose()` 原样恢复。
- `dispose()` 幂等，只释放自有克隆材质，不触碰建筑资源。
- 旧入口默认 `legacyShadow=true` 保持原有全局阴影行为；新 building 实例默认不写全局环境，可选注入 `shadowController` 令牌。
- `getThresholdDescriptor()` 为 6B.3 Particle System 预留共享阈值接口，本阶段未迁移粒子系统。

## 6. 实测摘要

- `node --test test/*.test.mjs`：**54/54**。
- CPU 与 GLSL 阈值在 4 组配置下差异 **0.0003–0.0019**（8-bit render target 量化误差内）。
- 固定条件 Burj 解构 50%：calls 28、triangles 752,402、points 60,000；与 Stage 6A 截图平均像素差 **0.0109/255**，仅 1,670,400 通道中的 537 个差值 >8，视觉等价。
- 平移 1000 m + 绕 Y 旋转 90° 的立方体、嵌套 Mesh、开放式桁架与 InstancedMesh 均无 Shader 错误，溶解独立生效。
- `progress=0/0.25/0.5/0.75/1`：材质在 v>0 时被克隆替换，v=0 恢复原材质；反向与 cancel 后 state=INTACT、progress≈0。
- 两栋建筑（120 m / 80 m、不同位置与朝向、baseY 0/20、seed 不同）独立溶解 `uDissolve=0.25/0.75`；删除一个实例不影响另一个。
- Stage 2/3/4/5 入口回归通过（751,208 三角形、零 console 错误）；Stage 1 为 `KNOWN_FAIL` 历史归档缺陷。

## 7. 已知风险与延期项

- Stage 6B.3：Cancel 后 `Points.visible` 未复位、INTACT 仍提交 60,000 粒子、完全粒子态仍提交建筑几何、粒子 ID 命名空间、粒子目标与共享阈值同步。
- 后续：完整实例化几何 Bounds、Matrix 0.25 m 偏移在非均匀实例矩阵下误差、Planar/UV 映射完善、LOD/资源预算/世界阴影调度。
- 未做逐像素全量自动回归；固定条件截图差异已量化并记录。

## 8. 结论

Stage 6B.2 达成：Dissolve 从世界坐标假设迁移到统一 Building Local 契约，旧入口视觉与统计保持，多建筑独立溶解与 Matrix 同步成立。等待人工验收，不进入 Stage 6B.3。
