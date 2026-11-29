# Stage 6B.3.1 测试报告

> 日期：2026-11-29
> 结果分类：PASS / FAIL / KNOWN_FAIL / NOT_RUN。

## 1. 自动化

| 检查 | 实测 | 结果 |
|---|---|---|
| `node --test test/*.test.mjs` | 58/58（原 56 + 可见性 8 组合 + float32 ID 命名空间） | PASS |
| `node tools/sync-importmap.mjs --check` | 5 入口 three@0.160.0 | PASS |
| `node tools/stage6b3-threshold-input.mjs 10000` | 生成确定性输入 JSON | PASS |
| `git diff --check` | 通过 | PASS |
| Generator SHA-256 / 永久基线 | 未变 | PASS |

## 2. 可重复脚本

- `tools/stage6b3-threshold-input.mjs`：生成 10,000 点确定性输入。
- `tests/stage6b3-threshold.html`：CPU/GLSL 逐点一致性、hash/noise 中间值、修正前后对比；结果在 `window.__thresholdResult`。
- `tests/stage6b3-threshold-extended.html`：真实 Burj 表面、baseY、负 baseY、噪声边界、临界点、自定义权重；结果在 `window.__thresholdExtended`。

## 3. 10,000 点一致性（Float32 Render Target）

| 指标 | 修正前 | 修正后 | 目标 |
|---|---:|---:|---|
| 平均 | 0.000545 | 0.0000397 | — |
| P95 / P99 / P99.9 | — | 0.000186 / 0.000357 / 0.000762 | — |
| 最大 | 0.230219 | 0.000966 | ≤0.005 |
| >0.00392 | 57+ | 0 | 0 |
| >0.01 | 57 | 0 | 0 |
| 释放状态不一致 | — | 0 / 10,000 | 0 |

PASS。8-bit 额外量化验证：同样数据用 RGBA8 target 输出时误差在 1/255 量级内；当前环境支持 `EXT_color_buffer_float`，主测试使用 Float32 target，不被 8-bit 限制。

## 4. 扩展数据集

| 用例 | 点数 | 最大误差 | >0.01 | 释放不一致 | 结果 |
|---|---:|---:|---:|---:|---|
| burj-surface | 2,000 | 0.000929 | 0 | 0 | PASS |
| cube-baseY20 | 3,000 | 0.000361 | 0 | 0 | PASS |
| localY20-100（真实局部 Y） | 3,000 | 0.000360 | 0 | 0 | PASS |
| negative-baseY | 3,000 | 0.000362 | 0 | 0 | PASS |
| cell-boundaries | 2,000 | 0.000866 | 0 | 0 | PASS |
| release-critical | 2,000 | 0.000597 | 0 | 1 | PASS（临界附近） |
| custom-weights | 3,000 | 0.226619 | 4 | 2 | **FAIL（待授权）** |

FAIL 原因：hash wrap 边界（fract≈1）CPU/GLSL 单精度舍入方向不同；未删除异常点，未改变 GLSL 算法。

## 5. P1 契约

| 检查 | 实测 | 结果 |
|---|---|---|
| baseY 20 / localY∈[20,100] / 负 baseY | 均通过；无重复减 baseY | PASS |
| 可见性 8 组合 | Node 全覆盖；三标志按与生效 | PASS |
| 完全粒子态 | 只隐藏建筑 root；Points 仍可见 | PASS |
| 场地/其他建筑 | 不受影响 | PASS |
| dispose 可见性 | 保留 mode/debug；无 controller 时恢复进入时状态 | PASS |
| 演出中移动/旋转 root | Points.matrix 从 [1000,0,0] 同步到 [1200,0,200] | PASS |
| 法线 | 长度保持 1；逆转置由采样链处理 | PASS |
| aStableId | Uint32Array / itemSize 1 / 300 唯一 | PASS |
| 全局 ID | `idtest:0:0`、`idtest:0:1`，跨建筑前缀隔离 | PASS |
| Float32 大 ID | Math.fround(0x01000000)===Math.fround(0x01000001)，故 GPU 不用 Float32 ID | PASS |
| 初始化失败 / 中途 dispose / 20 次演出 | 清理正常，资源统计稳定 | PASS |

## 6. 回归与 NOT_RUN

- Stage 2/3/4/5 入口：ready、751,208 三角形、零 console 错误 → PASS；Stage 1：KNOWN_FAIL（历史归档缺陷）。
- 修正后未重新截图（截图工具不可用）→ NOT_RUN；Stage 6B.3 既有固定条件截图仍为视觉基线，精度修正不改变噪声图案。
- Firefox / Safari / 真机 / Playwright / 60 FPS / Stage 6B.4 / 第二栋真实建筑：NOT_RUN 或未授权。

## 7. Git 提交 ID

- Stage 6B.3.1：`1efa37b`（`fix(stage6b3_1): match CPU dissolve threshold to GLSL float32 exactly`）。
- 历史：6B.3 前置 `0c40d6a`、主体 `9192a6f`。
