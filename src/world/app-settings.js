/**
 * src/world/app-settings.js
 * Stage 6C 前置补充：AppShell 配置的纯函数解析（不依赖 THREE / DOM）。
 *
 * 关键契约：
 * - 部分覆盖不得丢失未覆盖的默认参数。
 * - 绝不修改传入的 CONFIG（每个 AppShell 得到独立的可变对象）。
 */

const SECTIONS = ['render', 'environment', 'camera', 'site', 'geometry'];

export function resolveAppSettings(options = {}, config) {
  const s = options.settings || {};
  const out = {
    seed: Number.isFinite(s.seed) ? s.seed : config.seed,
    building: s.building || config.building,
    shadow: s.shadow === undefined ? null : (s.shadow && typeof s.shadow === 'object' ? { ...s.shadow } : null)
  };
  for (const key of SECTIONS) {
    out[key] = { ...config[key], ...(s[key] && typeof s[key] === 'object' ? s[key] : {}) };
  }
  return out;
}

export function settingsSnapshot(config) {
  const snap = { seed: config.seed, building: config.building };
  for (const key of SECTIONS) snap[key] = { ...config[key] };
  return snap;
}
