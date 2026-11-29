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

/** seed 映射到噪声坐标偏移；GLSL uniform 为 float32，CPU 同步量化 */
export function dissolveSeedOffset(seed) {
  if (!Number.isFinite(seed)) return 0;
  return Math.fround((seed % 997) * 0.007);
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

// GLSL 单精度逐运算量化；CPU 用 Math.fround 模拟，避免 double 与 float32 在 hash 上分叉
const f = Math.fround;
// GLSL 字面量先量化为 float32，再参与运算；否则 double 常量会让 CPU 结果与 GPU 分叉
const F_1031 = f(0.1031), F_1030 = f(0.1030), F_0973 = f(0.0973), F_3333 = f(33.33);
const F_003 = f(0.03), F_075 = f(0.75), F_025 = f(0.25), F_07 = f(0.7), F_03 = f(0.3), F_EPS = f(0.0001);
function fract(x) { const v = f(x); return f(v - Math.floor(v)); }
// GLSL mix(x,y,a) = x*(1-a) + y*a，按规范顺序模拟（不是 a+(b-a)*t 的浮点顺序）
function mix(a, b, t) { return f(f(a * f(1 - t)) + f(b * t)); }

/**
 * 与 GLSL s4b_hash31 逐运算对应（含常量偏移与 q.yxz 点乘顺序）。
 */
export function hash31(x, y, z) {
  let qx = fract(f(f(x) * F_1031));
  let qy = fract(f(f(y) * F_1031));
  let qz = fract(f(f(z) * F_1031));
  const dot = f(
    f(qx * f(qy + F_3333)) +
    f(qy * f(qz + F_3333)) +
    f(qz * f(qx + F_3333))
  );
  qx = f(qx + dot); qy = f(qy + dot); qz = f(qz + dot);
  return fract(f(f(qx + qy) * qz));
}

export function noise3D(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx0 = f(f(x) - ix), fy0 = f(f(y) - iy), fz0 = f(f(z) - iz);
  const fx = f(f(fx0 * fx0) * f(3 - 2 * fx0));
  const fy = f(f(fy0 * fy0) * f(3 - 2 * fy0));
  const fz = f(f(fz0 * fz0) * f(3 - 2 * fz0));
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
  const off = f(cfg.seedOffset);
  const scale = f(cfg.noiseScale);
  const qx = f(f(f(x) + off) * scale);
  const qy = f(f(f(f(y) - f(cfg.baseY)) + f(off * F_07)) * scale);
  const qz = f(f(f(z) - f(off * F_03)) * scale);
  const n = noise3D(qx, qy, qz);
  const h = f(Math.max(cfg.height, F_EPS));
  const nh = Math.max(0, Math.min(1, f(f(f(y) - f(cfg.baseY)) / h)));
  const release = f(f(f(1 - nh) * f(cfg.heightWeight)) + f(n * f(cfg.noiseWeight)));
  return Math.max(0, Math.min(1, release));
}
