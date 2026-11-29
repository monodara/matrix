# Stage 6B.3.2 实现报告：GPU 权威阈值专项验证

> 状态：专项验证完成；**GPU 方案未满足全部验收目标，未并入正式视觉路径**，等待人工审查。
> 日期：2026-11-29
> 授权：仅 Stage 6B.3.2；未实施 Stage 6B.4，未改 Generator，未扩大重构。
> 本阶段提交：`3b6bb2a`；历史提交见 `reports/STAGE6B3_2_TEST_REPORT.md` §8。

## 1. 审计：aRelease 的调用方

| 位置 | 用途 | 处置 |
|---|---|---|
| `src/particle-system.js:374` | CPU `releaseThreshold()` 预烘焙 `aRelease` | 保留；CPU 路径仍为正式路径 |
| `:386` | 绑定 `aRelease` BufferAttribute | **保留**，未删除属性 |
| Vertex Shader `float local = ...` | 由 release 计算局部释放进度 | 增加 GPU release 分支，但默认关闭 |
| `src/dissolve-material.js:48/156` | 建筑材质 Fragment 的 `s4b_release_ex` | 未改；同一 GLSL 源码 |
| `src/matrix-effect.js:116` | Matrix Fragment 的 `s4b_release_ex` | 未改；同一 GLSL 源码 |
| 测试脚本 | `releaseThreshold()` 用于诊断/对照 | 保留 |

## 2. 独立实验

- `src/particle-system.js` 导出 `PARTICLE_VERTEX_SHADER`，其中加入 `uUseGpuRelease` 与六个阈值 uniform；启用时用 `s4b_release_ex(position, ...)` 计算 release，`position` 是**原始 Building Local 表面目标**，不是散射/动画/外移坐标。
- `tests/stage6b3_2-gpu-threshold.html` 直接复用导出的实际 Vertex Shader（只替换测试输出坐标与 `gl_PointSize`，不改 release 计算），用 Float32 Render Target 输出 `vRelease`；同时用同一份 `NOISE_GLSL` 在 Fragment Shader 中计算阈值，验证 Vertex/Fragment 一致性。
- **正式视觉路径默认仍用 CPU 预计算**：`uUseGpuRelease` 默认 0；只有显式 `options.useGpuRelease === true` 才启用 GPU 分支。未改变 GLSL hash/噪声/溶解图案。

## 3. 100,004 点测试（5 组配置）

| 配置 | 点数 | CPU vs GPU Vertex 最大 / P99 | >0.01 | 释放不一致 | Vertex vs Fragment 最大 |
|---|---:|---:|---:|---:|---:|
| default height=828 | 20,000 | 0.5091 / 0.00033 | 25 | 1 | 0.5091 |
| custom-weights height=632 | 20,004 | 0.3770 / 0.00053 | 15 | 2 | 0.3770 |
| baseY=20 | 20,000 | 0.6745 / 0.00020 | 1 | 1 | 0.6745 |
| baseY=-30 | 20,000 | 0.0303 / 0.00017 | 1 | 0 | 0.0303 |
| 边界/临界 | 20,000 | 0.2846 / 0.00050 | 1 | 1 | 0.2846 |

结论：

- 平均误差很小（0.000012–0.000130），P99 均在 0.00053 内；但**最大误差仍达 0.51–0.67**，且仍有 1–25 个 >0.01 的点。
- **Vertex Shader 与 Fragment Shader 使用同一 GLSL 函数仍产生分歧**，证明“同一源码必然输出相同”的假设不成立；差异来自编译优化/插值/单精度舍入，集中在 `fract≈1` 的 hash-wrap 边界。
- 原 4 个异常点在 GPU Vertex 路径下已修正（最大差 0.000051，见 `reports/stage6b3_2-original-anomalies.json`），但 100k 数据集中产生了新的 wrap 异常点，不能声明全面通过。

## 4. 性能对比（实测，非可靠 GPU timer）

| 场景 | 粒子数 | 初始化 | 30 帧墙钟（gl.finish） | calls | points | GPU 字节 |
|---|---:|---:|---:|---:|---:|---:|
| Low | 20,000 | 16.5 ms | 28.8 ms | 2 | 20,000 | 1,120,000 |
| Mid | 60,000 | 45.8 ms | 7.8 ms | 2 | 60,000 | 3,360,000 |
| High | 150,000 | 99.9 ms | 7.5 ms | 2 | 150,000 | 8,400,000 |
| 双实例 | 40,000 | — | 7.6 ms | 2 | 20,000×2 | — |
| Stage 5 Day 演出 | 60,000 | — | 72.4 ms | 28 | 60,000 | — |
| Stage 5 Matrix 演出 | 60,000 | — | 43.5 ms | 25 | 60,000 | — |

CPU 100k 预计算耗时 22.3 ms。`EXT_disjoint_timer_query_webgl2` 存在，但未实现 timer query；上表是 `performance.now + gl.finish` 墙钟时间，受浏览器调度影响，**真正的 GPU frame time 标记 NOT_RUN**。不能仅凭 draw call 不变宣称无性能下降。

## 5. 备选方案比较（隔离评估，未合并）

| 方案 | 视觉变化 | 跨平台确定性 | 性能 | 内存 | 复杂度 | 结论 |
|---|---|---|---|---|---|---|
| A 确定性整数 Hash | **会改变噪声图案** | 高 | 相当 | 相当 | 中 | 需批准后才能进入正式视觉路径 |
| B 共享确定性 Noise Texture | 若由现有 GLSL 生成可保持图案；否则会变 | 高（纹理采样） | 好（查表） | 额外纹理 | 中高 | 需批准；可继续作为优先备选 |
| C GPU 一次性阈值计算并缓存 | 若由现有 GLSL 生成可保持图案 | 高 | 初始化一次，演出更省 | 阈值纹理 | 中 | 需批准；与 B 可合并评估 |
| 当前 CPU fround | 无（已验收） | 高（默认配置） | 已测 | 无额外 | 低 | 保留为正式路径，仍有 hash-wrap 边缘分歧 |

## 6. 视觉回归

修正后重新生成固定条件截图：`screenshots/stage6b32-01-day-dissolve-50.jpg`、`stage6b32-02-matrix-dissolve-50.jpg`（800×696、DPR 1、相机 `(760,210,1150)→(0,330,0)`、progress=0.5、uTime=0）。Day `calls=28 / triangles=752,402 / points=60,000`，Matrix `calls=25 / triangles=287,382 / points=60,000`，与 Stage 6B.3 基线一致，未见明显视觉回归。

## 7. 结论与边界

原 4 个异常点被 GPU 路径修正，但 100k 测试仍存在新的 hash-wrap 分歧，且 Vertex/Fragment 同源函数输出不一致，**未达到建议验收目标**。因此不并入正式视觉路径；`uUseGpuRelease` 默认 0，CPU 预计算仍为正式实现。按你的要求停止，等待是否授权备选方案 A/B/C 的进一步决定。
