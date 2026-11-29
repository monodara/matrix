/**
 * src/world/dissolve-options.js
 * Stage 6B.2：Dissolve 阈值契约（纯函数，无 THREE / DOM 依赖）。
 * CPU 与 GLSL 必须逐项对应；默认参数保持 Stage 4B/5 的视觉不变。
 */

import { normalizeHeight } from './matrix-options.js';

export { normalizeHeight };

export const DISSOLVE_DEFAULTS = Object.freeze({
  height: 828,
  baseY: 0,
  seed: 0,
  noiseScale: 0.03,
  heightWeight: 0.75,
  noiseWeight: 0.25
});

/** seed 映射到噪声坐标偏移；默认 seed=0 时完全等同旧版 */
export function dissolveSeedOffset(seed) {
  if (!Number.isFinite(seed)) return 0;
  return (seed % 997) * 0.007;
}

export function resolveDissolveOptions(options = {}, source = {}) {
  const cfg = { ...DISSOLVE_DEFAULTS, ...options };
  const injectedHeight = options.height ?? options.totalHeight;
  const height = Number.isFinite(injectedHeight)
    ? injectedHeight
    : Number(source?.height ?? source?.totalHeight);
  cfg.height = Number.isFinite(height) && height > 0 ? height : DISSOLVE_DEFAULTS.height;
  cfg.baseY = Number.isFinite(cfg.baseY) ? cfg.baseY : 0;
  cfg.seed = Number.isFinite(cfg.seed) ? cfg.seed : 0;
  cfg.noiseScale = Number.isFinite(cfg.noiseScale) && cfg.noiseScale > 0 ? cfg.noiseScale : DISSOLVE_DEFAULTS.noiseScale;
  cfg.heightWeight = Number.isFinite(cfg.heightWeight) ? cfg.heightWeight : DISSOLVE_DEFAULTS.heightWeight;
  cfg.noiseWeight = Number.isFinite(cfg.noiseWeight) ? cfg.noiseWeight : DISSOLVE_DEFAULTS.noiseWeight;
  cfg.seedOffset = dissolveSeedOffset(cfg.seed);
  return cfg;
}

/** 与 GLSL s4b_hash31 对应的 CPU 实现 */
export function hash31(x, y, z) {
  let px = (x * 0.1031) % 1; if (px < 0) px += 1;
  let py = (y * 0.1031) % 1; if (py < 0) py += 1;
  let pz = (z * 0.1031) % 1; if (pz < 0) pz += 1;
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d; py += d; pz += d;
  const r = (px + py) * pz;
  return ((r % 1) + 1) % 1;
}

export function noise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const mix = (a, b, t) => a + (b - a) * t;
  const n000 = hash31(ix, iy, iz);
  const n100 = hash31(ix + 1, iy, iz);
  const n010 = hash31(ix, iy + 1, iz);
  const n110 = hash31(ix + 1, iy + 1, iz);
  const n001 = hash31(ix, iy, iz + 1);
  const n101 = hash31(ix + 1, iy, iz + 1);
  const n011 = hash31(ix, iy + 1, iz + 1);
  const n111 = hash31(ix + 1, iy + 1, iz + 1);
  return mix(
    mix(mix(n000, n100, fx), mix(n010, n110, fx), fy),
    mix(mix(n001, n101, fx), mix(n011, n111, fx), fy),
    fz
  );
}

/**
 * Building Local 释放阈值。第二参数兼容旧签名 releaseThreshold(pos, totalHeight)。
 * 旧调用 `releaseThreshold(pos, 828)` 与新调用 `releaseThreshold(pos, {})` 结果一致。
 */
export function releaseThreshold(localPos, optionsOrHeight = {}) {
  const opts = Number.isFinite(optionsOrHeight)
    ? { height: optionsOrHeight }
    : (optionsOrHeight || {});
  const cfg = resolveDissolveOptions(opts);
  const x = Array.isArray(localPos) ? localPos[0] : localPos.x;
  const y = Array.isArray(localPos) ? localPos[1] : localPos.y;
  const z = Array.isArray(localPos) ? localPos[2] : localPos.z;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return 0;
  const off = cfg.seedOffset;
  const n = noise3D(
    (x + off) * cfg.noiseScale,
    (y - cfg.baseY + off * 0.7) * cfg.noiseScale,
    (z - off * 0.3) * cfg.noiseScale
  );
  const nh = normalizeHeight(y, cfg.baseY, cfg.height);
  return Math.max(0, Math.min(1, (1 - nh) * cfg.heightWeight + n * cfg.noiseWeight));
}
