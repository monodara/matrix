import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISSOLVE_DEFAULTS,
  resolveDissolveOptions,
  dissolveSeedOffset,
  releaseThreshold,
  noise3D
} from '../src/world/dissolve-options.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('默认溶解参数与 Stage 4B/5 一致', () => {
  const cfg = resolveDissolveOptions();
  assert.equal(cfg.height, 828);
  assert.equal(cfg.baseY, 0);
  assert.equal(cfg.seedOffset, 0);
  assert.equal(cfg.noiseScale, 0.03);
  assert.equal(cfg.heightWeight, 0.75);
  assert.equal(cfg.noiseWeight, 0.25);
  assert.deepEqual(DISSOLVE_DEFAULTS, {
    height: 828, baseY: 0, seed: 0, noiseScale: 0.03, heightWeight: 0.75, noiseWeight: 0.25
  });
});

test('旧签名 releaseThreshold(pos, height) 与新默认契约等价', () => {
  const p = [12.5, 531.25, -33.75];
  assert.equal(releaseThreshold(p, 828), releaseThreshold(p, {}));
  assert.equal(releaseThreshold(p, 828), releaseThreshold(p, { height: 828 }));
});

test('baseY / height / seed / 权重可注入；非法值回退', () => {
  const cfg = resolveDissolveOptions({ height: 632, baseY: 50, seed: 7, noiseScale: 0.02, heightWeight: 0.7, noiseWeight: 0.3 });
  assert.equal(cfg.height, 632);
  assert.equal(cfg.baseY, 50);
  assert.equal(cfg.seed, 7);
  assert.equal(cfg.seedOffset, dissolveSeedOffset(7));
  assert.equal(cfg.noiseScale, 0.02);
  const bad = resolveDissolveOptions({ height: 0, noiseScale: -1, baseY: NaN, seed: NaN });
  assert.equal(bad.height, 828);
  assert.equal(bad.noiseScale, 0.03);
  assert.equal(bad.baseY, 0);
  assert.equal(bad.seed, 0);
});

test('阈值公式：从上往下释放，边界钳制到 [0,1]', () => {
  const opts = { height: 100, baseY: 20 };
  const bottom = releaseThreshold([0, 20, 0], opts); // normalized=0
  const top = releaseThreshold([0, 120, 0], opts);   // normalized=1
  assert.ok(bottom >= top, `${bottom} >= ${top}`);
  assert.ok(releaseThreshold([0, -100, 0], opts) <= 1);
  assert.ok(releaseThreshold([0, 999, 0], opts) >= 0);
  const expected = () => {
    const cfg = resolveDissolveOptions(opts);
    const n = noise3D(0, (20 - 20 + 0) * 0.03, 0);
    return Math.max(0, Math.min(1, (1 - 0) * cfg.heightWeight + n * cfg.noiseWeight));
  };
  assert.ok(near(bottom, expected()));
});

test('CPU 阈值可复现（确定性）', () => {
  const p = [3.3, 44.4, 55.5];
  const a = releaseThreshold(p, { height: 300, baseY: 10, seed: 11 });
  const b = releaseThreshold(p, { height: 300, baseY: 10, seed: 11 });
  assert.equal(a, b);
  assert.notEqual(a, releaseThreshold(p, { height: 300, baseY: 10, seed: 12 }));
});
