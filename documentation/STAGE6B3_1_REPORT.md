# Stage 6B.3.1 实现报告：精度与契约补充修正

> 状态：已实施并实测，等待人工验收。
> 日期：2026-11-29
> 授权：仅精度与契约补充修正；未实施 Stage 6B.4、ModeController/AppShell/WorldShell 迁移或第二栋真实地标。
> 本阶段提交：`1efa37b`；历史提交见 `reports/STAGE6B3_1_TEST_REPORT.md` §7。

## 1. P0 根因与修正

原 10,000 点结果（平均 0.00139、P95 0.00197、P99 0.00228、最大 0.23195、57 点 >0.01）并非输出量化导致（1/255≈0.00392）。实际根因有两层：

1. **诊断脚本索引错误**：Float32 DataTexture 使用 RGBA 四分量，但旧诊断按 3 分量索引读取 CPU 位置，导致比较的不是同一点；修正为 `i*4` 后误差从 ~0.9 量级降至真实量级。
2. **CPU 使用 JS double 常量/运算**：GLSL 的 `0.1031`、`33.33`、`mix`、`fract` 全在 float32 下执行，CPU 用 double 常量与 `a+(b-a)*t`，`hash31` 在格点处微小差异经 fract 放大为完全不同的噪声值。

修正：

- `src/world/dissolve-options.js`：`hash31/noise3D/releaseThreshold` 每一步用 `Math.fround` 模拟 GLSL float32，常量先量化为 float32，`mix` 改为 GLSL 规范顺序 `x*(1-t)+y*t`，输入坐标先 `Math.fround`。
- **GLSL 溶解算法与噪声公式完全未改**，原有溶解边界/视觉风格保留；未替换整个算法，未使用共享噪声纹理或 GPU 统一计算。
- `tests/stage6b3-threshold.html`：修正 RGBA 索引、使用独立 ShaderMaterial 避免 `uniform int` 分支编译问题、加入修正前 CPU 实现用于同场对比。

## 2. 修正前后（同一 10,000 点，Float32 render target）

| 指标 | 修正前 | 修正后 |
|---|---:|---:|
| 平均绝对误差 | 0.000545 | **0.0000397** |
| P95 / P99 / P99.9 | — | 0.000186 / 0.000357 / 0.000762 |
| 最大误差 | 0.230219 | **0.000966** |
| >1/255 | 57+ | **0** |
| >0.01 | 57 | **0** |
| 释放状态不一致 | — | **0 / 10,000** |

原始数据、异常点与前 20 大点：`reports/stage6b3_1-threshold-inputs.json`、`reports/stage6b3_1-threshold-anomalies.json`。

## 3. 扩展数据集

`tests/stage6b3-threshold-extended.html`（结果 `reports/stage6b3_1-extended-results.json`）：真实 Burj 表面采样 2,000 点、cube baseY=20、local Y∈[20,100]、负 baseY、噪声单元边界、释放临界点、自定义 height/noiseScale/权重。

- 默认/Burj/baseY/负 baseY/边界/临界配置：最大误差 0.00036–0.00093，0 点 >0.01，释放不一致最多 1/10,000（临界附近）。
- **未达标配置**：`custom-weights`（height=632, seed=17, noiseScale=0.05, weights 0.6/0.4）有 4/3,000 点误差 >0.01（最大 0.2266），源于 `hash31` 在 fract≈1 的 wrap 边界上 CPU/GLSL 单精度舍入方向不同；GLSL 未改，不能以删除异常点或放宽口径消除。替代方案（整数 hash / 共享噪声纹理 / GPU 统一计算）需另行授权。

## 4. P1 契约核实

- **baseY**：cube baseY=20 与 localY∈[20,100] 两组均通过；`releaseThreshold` 只做一次 `(localY-baseY)/height` 归一化，无重复减 baseY；Matrix/Dissolve/Particle 共用同一 descriptor。
- **可见性**：三标志 8 种组合全部由 Node 测试覆盖；完全粒子态只调用 `visibility.setShowVisible(false)`，Points 在 scene 下不被隐藏；场地/其他建筑不受影响；`dispose()` 只释放演出标志，保留 mode/debug 调用方状态；无 visibility 时恢复进入时记录的 root 可见性。
- **矩阵跟随**：演出中把 root 从 `[1000,0,0]` 移到 `[1200,0,200]` 并旋转到 π，Points.matrix 同步更新；法线长度保持 1；重组后提交量 0。scene 非单位变换仍为明确限制。
- **稳定 ID**：实际 `aStableId` 为 `Uint32Array`、itemSize 1、300 个粒子 300 个唯一 ID；GLSL 不读取完整 ID，GPU 端不使用 Float32 版本；全局键 `instanceId:category:index`，不同建筑不冲突；相同配置/seed 重建一致。
- **资源**：56 B/粒子；初始/演出/重组/Cancel 提交量符合 Stage 6B.3；初始化失败与中途 dispose 清理已验证；20 次演出资源统计稳定。

## 5. 修改文件

`src/world/dissolve-options.js`、`src/particle-system.js`、`tests/stage6b3-threshold.html`、`tests/stage6b3-threshold-extended.html`、`tools/stage6b3-threshold-input.mjs`、`test/stage4a-utils.test.mjs`、`test/stage6a-world-contract.test.mjs`、报告与 JSON 数据。

## 6. 未解决风险

- `custom-weights` 配置的 4/3,000 个 hash wrap 边界点仍超 0.01；需授权后才能更换 hash/噪声实现。
- 修正后未重新截图（浏览器截图工具在验证阶段不可用）；Stage 6B.3 固定条件截图仍作为视觉基线，精度修正只改变 <0.001 的阈值边界，不改变噪声图案。
- Firefox/Safari/真机/Playwright/60 FPS、Stage 6B.4、第二栋真实建筑：NOT_RUN / 未授权。

## 7. 结论

P0 根因已定位并修正，原噪声算法与视觉不变；默认与真实 Burj 测试达到建议验收目标；一个非默认配置仍有少量 hash wrap 误差，如实记录并待授权处理。等待人工验收，不进入 Stage 6B.4。
