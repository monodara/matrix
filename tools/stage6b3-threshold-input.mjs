/**
 * tools/stage6b3-threshold-input.mjs
 * 生成 Stage 6B.3.1 CPU/GLSL 阈值一致性测试的确定性输入集。
 * 运行：node tools/stage6b3-threshold-input.mjs [count]
 * 输出：reports/stage6b3_1-threshold-inputs.json
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng } from '../src/config.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const count = Number(process.argv[2]) || 10000;
const rng = createRng(424242);
const positions = [];
for (let i = 0; i < count; i++) {
  positions.push((rng() * 2 - 1) * 120, rng() * 900, (rng() * 2 - 1) * 120);
}
const payload = {
  generator: 'createRng(424242)',
  note: 'deterministic; positions are rounded to Float32 because they are uploaded as Float32 DataTexture',
  config: { height: 828, baseY: 0, seed: 0, noiseScale: 0.03, heightWeight: 0.75, noiseWeight: 0.25 },
  count,
  positions
};
writeFileSync(join(ROOT, 'reports/stage6b3_1-threshold-inputs.json'), JSON.stringify(payload));
console.log(`wrote ${count} deterministic points to reports/stage6b3_1-threshold-inputs.json`);
