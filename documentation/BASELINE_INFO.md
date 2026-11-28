
Burj Khalifa Matrix
Stage 2 Accepted Baseline

状态：用户已在本地浏览器验收通过

主入口：index-stage2-test.html
主程序：src/main-stage2-test.js
建筑生成器：src/burj-generator-stage2-final.js
配置：src/config.js

热修复：2026-11-28（commit ebdacc9）
- 修复 sampleSurface 缓存冲突（D1），sampleSurface(n>0) 恢复可用
- 恢复 getFloorLevels()
- getStats() 补齐 Stage 1 兼容字段
- getTiers() 拷贝 ringYs
修复前的验收版本：git 标签 stage2-baseline（commit bfdb2d3）

原始第一阶段文件也已保留，用于回滚和兼容性对照。

规则：
1. 不直接修改本基线。
2. 后续阶段从本基线复制开发。
3. 每个阶段验收通过后建立新的独立基线。
4. 不允许未经测试覆盖已验收版本。

后续变更（均为 2026-11-28，当前工作树已不再是纯 Stage 2 基线）：
- `f511a8e`：四份文档移入 `documentation/`；
- `6b1635f`：文案/健壮性修正（标题、HUD、onerror、`index-stage1.html`、`nextPaint` 兜底、深冻结 `FACADE_DEFAULTS`、相机防穿模、favicon）；
- `797e642`：尖塔/裙楼改为读取 `BURJ_PARAMS`，几何与统计零变化；
- `edd0a03` 起：Stage 3 Matrix 表面字符流，最新版本 `5966499`（默认速度 20 m/s）。详见 `documentation/STAGE3_REPORT.md`。

冻结基线始终以 git 标签 `stage2-baseline`（commit `bfdb2d3`）为准，未随上述变更移动。
