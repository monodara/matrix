# Stage 6B.3.2 测试报告

> 日期：2026-11-29
> 分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 静态与回归

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 58/58 | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口 three@0.160.0 | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 永久冻结基线 | 未变 | PASS |
| Stage 2/3/4/5 入口 | ready、751,208 三角形、零 console 错误 | PASS |
| Stage 1 | 历史归档错误 | KNOWN_FAIL |
| INTACT / Cancel / 重组完成 0 points；完全粒子态建筑停止提交；20 次演出资源稳定；多实例隔离 | 保持 Stage 6B.3 结果 | PASS |

## 2. 可重复脚本

- `tools/stage6b3_2-input.mjs`：生成 100,004 点（5 组）+ 原 4 异常点，输出 `reports/stage6b3_2-threshold-inputs.json`。
- `tests/stage6b3_2-gpu-threshold.html`：直接复用实际 `PARTICLE_VERTEX_SHADER` 计算 `vRelease`，并用同一 `NOISE_GLSL` 在 Fragment Shader 中对照；结果在 `window.__gpuThresholdResult`。

## 3. 100,004 点结果（Float32 Render Target）

| 配置 | 点数 | 平均 | P95 | P99 | P99.9 | 最大 | >0.01 | 释放不一致 | 结果 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| default | 20,000 | 0.000121 | 0.000154 | 0.000335 | 0.020 | 0.509 | 25 | 1 | **FAIL** |
| custom-weights | 20,004 | 0.000130 | 0.000257 | 0.000532 | 0.0024 | 0.377 | 15 | 2 | **FAIL** |
| baseY=20 | 20,000 | 0.000050 | 0.000094 | 0.000195 | 0.00032 | 0.675 | 1 | 1 | **FAIL** |
| baseY=-30 | 20,000 | 0.000012 | 0.000077 | 0.000171 | 0.00023 | 0.030 | 1 | 0 | FAIL（仅 1 点 >0.01） |
| 边界/临界 | 20,000 | 0.000053 | 0.000190 | 0.000502 | 0.00072 | 0.285 | 1 | 1 | **FAIL** |

Vertex vs Fragment 同样出现最大 0.03–0.67 的分歧，证实同一 GLSL 源码在 Vertex/Fragment 阶段不保证一致（编译优化/舍入差异）。

## 4. 原异常点

`reports/stage6b3_2-original-anomalies.json`：4 个点的 CPU vs GPU Vertex 最大差 0.000051，全部释放状态一致。原异常被解决，但数据集中出现新的 wrap 异常点，不能据此宣布整体通过。

## 5. 性能

| 场景 | 粒子 | 初始化 | 30 帧墙钟 | calls | points | bytes |
|---|---:|---:|---:|---:|---:|---:|
| Low | 20,000 | 16.5 ms | 28.8 ms | 2 | 20,000 | 1,120,000 |
| Mid | 60,000 | 45.8 ms | 7.8 ms | 2 | 60,000 | 3,360,000 |
| High | 150,000 | 99.9 ms | 7.5 ms | 2 | 150,000 | 8,400,000 |
| 双实例 | 40,000 | — | 7.6 ms | 2 | 20,000×2 | — |
| Day 演出 | 60,000 | — | 72.4 ms | 28 | 60,000 | — |
| Matrix 演出 | 60,000 | — | 43.5 ms | 25 | 60,000 | — |
| CPU 100k 预计算 | 100,004 | 22.3 ms | — | — | — | — |

`EXT_disjoint_timer_query_webgl2` 存在但未接入；上表是 wall-clock + gl.finish，真实 GPU frame time：**NOT_RUN**。

## 6. 视觉回归截图

固定条件（800×696 / DPR 1 / 相机 `(760,210,1150)→(0,330,0)` / progress=0.5 / uTime=0）重新生成：

- `screenshots/stage6b32-01-day-dissolve-50.jpg`：calls 28、triangles 752,402、points 60,000。
- `screenshots/stage6b32-02-matrix-dissolve-50.jpg`：calls 25、triangles 287,382、points 60,000。

与 Stage 6B.3 基线一致，未见明显视觉回归。

## 7. 正式路径状态

`uUseGpuRelease` 默认 0；`aRelease` 属性与 CPU 预计算保留；GLSL 噪声未改。GPU 路径仅在显式选项中启用，属隔离实验，未并入正式视觉路径。

## 8. Git 提交 ID

- Stage 6B.3.2：`3b6bb2a`（`test(stage6b32): validate GPU-authoritative dissolve threshold in isolation`）。
- 历史：6B.3.1 `1efa37b`、6B.3 `9192a6f`。

## 9. NOT_RUN / 未授权

真实 GPU timer query、Firefox/Safari/真机、60 FPS 标准化、Stage 6B.4、备选方案 A/B/C 的正式合并：NOT_RUN 或未授权。
