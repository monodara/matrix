/**
 * src/world/matrix-options.js
 * Stage 6B.1：Matrix Effect 的建筑可注入参数（纯函数，无 THREE 依赖）。
 * 默认值必须与 Stage 3/4/5 原有行为完全一致；派生值只在显式开启 deriveFromHeight 时使用。
 */

export const LEGACY_MATRIX_DEFAULTS = Object.freeze({
  speed: 20,
  columnCount: 112,
  rowHeightMeters: 4.8,
  tailLength: 180,
  brightness: 1.5,
  intensity: 1.7,
  color: 0x39ff88,
  seed: 20100104,
  flicker: 0.18,
  normalGate: 0.5,
  span: 860,
  totalHeight: 828,
  baseY: 0,
  mapping: 'azimuth',
  planarWidth: 120
});

const MAPPING_MODES = Object.freeze({ azimuth: 0, planar: 1, uv: 2 });

export function mappingMode(kind) {
  return MAPPING_MODES[kind] ?? 0;
}

/**
 * Building Local 高度归一化：(localY - baseY) / height。
 * 非法高度或零高度返回 0；超出范围钳制到 [0,1]（溶解阈值与字符行共用）。
 */
export function normalizeHeight(localY, baseY, height) {
  if (!Number.isFinite(localY) || !Number.isFinite(baseY) || !Number.isFinite(height) || height <= 0) return 0;
  return Math.max(0, Math.min(1, (localY - baseY) / height));
}

/**
 * 解析注入参数。未提供任何建筑派生选项时返回与旧版完全一致的默认值。
 * @param {object} options 调用方注入；deriveFromHeight=true 时按高度派生 span/tailLength
 * @param {object} source 可选：{totalHeight} 的来源（generator.data 或 building descriptor）
 */
export function resolveMatrixOptions(options = {}, source = {}) {
  const cfg = { ...LEGACY_MATRIX_DEFAULTS, ...options };
  const injectedHeight = options.totalHeight;
  const height = Number.isFinite(injectedHeight)
    ? injectedHeight
    : Number(source?.totalHeight ?? source?.height);
  cfg.totalHeight = Number.isFinite(height) && height > 0 ? height : LEGACY_MATRIX_DEFAULTS.totalHeight;
  cfg.baseY = Number.isFinite(cfg.baseY) ? cfg.baseY : 0;

  if (options.deriveFromHeight) {
    cfg.span = +(cfg.totalHeight + (LEGACY_MATRIX_DEFAULTS.span - LEGACY_MATRIX_DEFAULTS.totalHeight)).toFixed(3);
    cfg.tailLength = Math.max(1, Math.ceil((cfg.totalHeight + 36) / cfg.rowHeightMeters));
  }
  if (!Number.isFinite(cfg.span) || cfg.span <= 0) cfg.span = LEGACY_MATRIX_DEFAULTS.span;
  if (!Number.isFinite(cfg.tailLength) || cfg.tailLength <= 0) cfg.tailLength = LEGACY_MATRIX_DEFAULTS.tailLength;
  if (!Number.isFinite(cfg.columnCount) || cfg.columnCount <= 0) cfg.columnCount = LEGACY_MATRIX_DEFAULTS.columnCount;
  if (!Number.isFinite(cfg.rowHeightMeters) || cfg.rowHeightMeters <= 0) cfg.rowHeightMeters = LEGACY_MATRIX_DEFAULTS.rowHeightMeters;
  if (!Number.isFinite(cfg.planarWidth) || cfg.planarWidth <= 0) cfg.planarWidth = LEGACY_MATRIX_DEFAULTS.planarWidth;

  cfg.mappingMode = mappingMode(cfg.mapping);
  return cfg;
}
