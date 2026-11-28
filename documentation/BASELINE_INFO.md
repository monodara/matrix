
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
