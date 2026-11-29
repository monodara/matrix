/**
 * src/world/bounds.js
 * Stage 6B.5：Bounds 契约（纯函数，无 THREE 依赖）。
 *
 * 区分 Building Local Bounds、Building World Bounds、Scene Aggregate Bounds、
 * Site Bounds、Particle Animation Bounds；相机/场地/阴影不得混用。
 */

export function normalizeBounds(bounds) {
  if (!bounds || !Array.isArray(bounds.min) || !Array.isArray(bounds.max)) return null;
  if (bounds.min.length !== 3 || bounds.max.length !== 3) return null;
  if (![...bounds.min, ...bounds.max].every(Number.isFinite)) return null;
  const min = [0, 1, 2].map(i => Math.min(bounds.min[i], bounds.max[i]));
  const max = [0, 1, 2].map(i => Math.max(bounds.min[i], bounds.max[i]));
  return { min, max };
}

/** Building Local → World AABB：绕 Y 轴旋转后取 8 角点，不能只给中心加平移 */
export function transformBuildingBounds(local, placement = {}) {
  const b = normalizeBounds(local);
  if (!b) return null;
  const px = Number.isFinite(placement.position?.[0]) ? placement.position[0] : 0;
  const py = Number.isFinite(placement.position?.[1]) ? placement.position[1] : 0;
  const pz = Number.isFinite(placement.position?.[2]) ? placement.position[2] : 0;
  const a = Number.isFinite(placement.rotationY) ? placement.rotationY : 0;
  const c = Math.cos(a), s = Math.sin(a);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]]) {
    for (const y of [b.min[1], b.max[1]]) {
      for (const z of [b.min[2], b.max[2]]) {
        const wx = x * c + z * s + px;
        const wy = y + py;
        const wz = -x * s + z * c + pz;
        for (let i = 0; i < 3; i++) {
          const v = [wx, wy, wz][i];
          min[i] = Math.min(min[i], v);
          max[i] = Math.max(max[i], v);
        }
      }
    }
  }
  return { min, max };
}

export function aggregateBounds(list) {
  const valid = (list || []).map(normalizeBounds).filter(Boolean);
  if (!valid.length) return null;
  const min = [0, 1, 2].map(i => Math.min(...valid.map(b => b.min[i])));
  const max = [0, 1, 2].map(i => Math.max(...valid.map(b => b.max[i])));
  return { min, max };
}

export function boundsCenter(b) {
  const n = normalizeBounds(b);
  if (!n) return [0, 0, 0];
  return [0, 1, 2].map(i => (n.min[i] + n.max[i]) / 2);
}

export function boundsSize(b) {
  const n = normalizeBounds(b);
  if (!n) return [0, 0, 0];
  return [0, 1, 2].map(i => n.max[i] - n.min[i]);
}

/** 依据有效 Bounds 与视口宽高比计算观察位姿；不自动覆盖用户操作 */
export function cameraFraming(bounds, aspect = 1, fov = 40, options = {}) {
  const n = normalizeBounds(bounds);
  if (!n) return null;
  const center = boundsCenter(n);
  const size = boundsSize(n);
  const radius = Math.max(1, Math.hypot(size[0], size[1], size[2]) / 2);
  const verticalFov = Math.max(1, fov) * Math.PI / 180;
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * Math.max(0.1, aspect));
  const distance = radius / Math.tan(Math.min(verticalFov, horizontalFov) / 2) * (options.padding || 1.3);
  const dir = Array.isArray(options.direction) ? options.direction : [0.55, 0.25, 1];
  const len = Math.hypot(...dir) || 1;
  return {
    target: center,
    position: [0, 1, 2].map(i => center[i] + dir[i] / len * distance),
    distance
  };
}

export function particleAnimationBounds(bounds, spread = 0, floatMax = 0) {
  const n = normalizeBounds(bounds);
  if (!n) return null;
  const pad = Math.max(0, spread) + Math.max(0, floatMax);
  return { min: n.min.map(v => v - pad), max: n.max.map(v => v + pad) };
}
