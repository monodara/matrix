/**
 * tools/stage6b3_2-input.mjs
 * Stage 6B.3.2：生成 100,000 个确定性 GPU 阈值测试点与多组参数。
 * 运行：node tools/stage6b3_2-input.mjs
 * 输出：reports/stage6b3_2-threshold-inputs.json
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng } from '../src/config.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PER = 20000;
const f = Math.fround;

function randomCase(seed, count, cfg, xr = 160, y0 = 0, y1 = null) {
  const r = createRng(seed), p = [];
  for (let i = 0; i < count; i++) {
    p.push(f((r() * 2 - 1) * xr), f(y0 + r() * ((y1 ?? cfg.height))), f((r() * 2 - 1) * xr));
  }
  return { config: cfg, positions: p };
}

const cases = [
  randomCase(424242, PER, { height: 828, baseY: 0, seed: 0, noiseScale: 0.03, heightWeight: 0.75, noiseWeight: 0.25 }),
  randomCase(777, PER, { height: 632, baseY: 0, seed: 17, noiseScale: 0.05, heightWeight: 0.6, noiseWeight: 0.4 }),
  randomCase(91017, PER, { height: 80, baseY: 20, seed: 5, noiseScale: 0.03, heightWeight: 0.75, noiseWeight: 0.25 }, 160, 20, 100),
  randomCase(13579, PER, { height: 120, baseY: -30, seed: 9, noiseScale: 0.02, heightWeight: 0.75, noiseWeight: 0.25 }, 160, -30, 90),
  (() => {
    const r = createRng(24680), p = [], cfg = { height: 300, baseY: 0, seed: 3, noiseScale: 0.03, heightWeight: 0.75, noiseWeight: 0.25 };
    for (let i = 0; i < PER; i++) {
      const k = (i % 21) - 10;
      const x = k / cfg.noiseScale + ((i % 2 ? 1 : -1) * 1e-4 / cfg.noiseScale);
      const y = cfg.height * (0.45 + r() * 0.1);
      p.push(f(x), f(y), f((r() * 2 - 1) * 160));
    }
    return { config: cfg, positions: p };
  })()
];

// 原 4 个异常点（Stage 6B.3.1 custom-weights）加入第二组，用于回归验证
const originalAnomalies = [
  [97.981, 305.414, 92.976],
  [-28.896, 99.669, -33.679],
  [-98.821, 84.663, -33.638],
  [-154.561, 70.081, -63.453]
];
for (const p of originalAnomalies) cases[1].positions.push(f(p[0]), f(p[1]), f(p[2]));

const payload = {
  generator: 'deterministic createRng seeds; positions Math.frounded',
  totalPoints: cases.reduce((s, c) => s + c.positions.length / 3, 0),
  originalAnomalies,
  cases
};
writeFileSync(join(ROOT, 'reports/stage6b3_2-threshold-inputs.json'), JSON.stringify(payload));
console.log(`wrote ${payload.totalPoints} points in ${cases.length} cases`);
