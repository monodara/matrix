import test from 'node:test';
import assert from 'node:assert/strict';
import { LEGACY_MATRIX_DEFAULTS, resolveMatrixOptions, mappingMode, normalizeHeight } from '../src/world/matrix-options.js';

test('Stage 3/4/5 默认参数完全保留', () => {
  const cfg = resolveMatrixOptions();
  for (const key of ['speed', 'columnCount', 'rowHeightMeters', 'tailLength', 'span', 'brightness', 'intensity', 'seed', 'flicker', 'normalGate', 'color']) {
    assert.equal(cfg[key], LEGACY_MATRIX_DEFAULTS[key], key);
  }
  assert.equal(cfg.totalHeight, 828);
  assert.equal(cfg.mappingMode, 0);
});

test('建筑高度与 span/tail/列数可注入，派生模式按高度调整', () => {
  const custom = resolveMatrixOptions({ totalHeight: 632, span: 660, tailLength: 140, columnCount: 80, mapping: 'planar', planarWidth: 60 });
  assert.equal(custom.totalHeight, 632);
  assert.equal(custom.span, 660);
  assert.equal(custom.tailLength, 140);
  assert.equal(custom.columnCount, 80);
  assert.equal(custom.mappingMode, 1);
  assert.equal(custom.planarWidth, 60);

  const derived = resolveMatrixOptions({ totalHeight: 632, deriveFromHeight: true }, { totalHeight: 999 });
  assert.equal(derived.totalHeight, 632);
  assert.equal(derived.span, 664);
  assert.equal(derived.tailLength, Math.ceil((632 + 36) / 4.8));
});

test('映射模式与非法值兜底', () => {
  assert.equal(mappingMode('azimuth'), 0);
  assert.equal(mappingMode('planar'), 1);
  assert.equal(mappingMode('uv'), 2);
  assert.equal(mappingMode('unknown'), 0);
  const bad = resolveMatrixOptions({ columnCount: 0, rowHeightMeters: -1, span: 0, tailLength: 0 });
  assert.equal(bad.columnCount, LEGACY_MATRIX_DEFAULTS.columnCount);
  assert.equal(bad.rowHeightMeters, LEGACY_MATRIX_DEFAULTS.rowHeightMeters);
  assert.equal(bad.span, LEGACY_MATRIX_DEFAULTS.span);
  assert.equal(bad.tailLength, LEGACY_MATRIX_DEFAULTS.tailLength);
});

test('未注入高度时从 generator.data 读取', () => {
  const cfg = resolveMatrixOptions({}, { totalHeight: 300 });
  assert.equal(cfg.totalHeight, 300);
});

test('baseY 默认 0，非法值回退；归一化高度钳制到 [0,1]', () => {
  assert.equal(resolveMatrixOptions().baseY, 0);
  assert.equal(resolveMatrixOptions({ baseY: 50 }).baseY, 50);
  assert.equal(resolveMatrixOptions({ baseY: NaN }).baseY, 0);
  assert.equal(normalizeHeight(100, 40, 120), 0.5);
  assert.equal(normalizeHeight(10, 40, 120), 0);
  assert.equal(normalizeHeight(200, 40, 120), 1);
  assert.equal(normalizeHeight(100, 40, 0), 0);
  assert.equal(normalizeHeight(NaN, 0, 100), 0);
});
