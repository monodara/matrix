/**
 * src/particle-utils.js
 * Stage 4A：粒子系统的纯函数（无 THREE / DOM 依赖，便于 Node 自动化测试）
 */

/** 九种采样类别 */
export const CATEGORY = Object.freeze({
  TOWER: 0,
  SPIRE: 1,
  PODIUM: 2,
  GLASS: 3,
  PODIUM_GLASS: 4,
  LOUVRE: 5,
  FIN: 6,
  TRIM: 7,
  ENTRANCE: 8
});

export const CATEGORY_COUNT = 9;
export const CATEGORY_NAMES = Object.freeze([
  'tower', 'spire', 'podium', 'glass', 'podiumGlass',
  'louvre', 'fin', 'trim', 'entrance'
]);

/** 状态枚举 */
export const STATE = Object.freeze({
  INTACT: 'INTACT',
  DISINTEGRATING: 'DISINTEGRATING',
  PARTICLES: 'PARTICLES',
  REASSEMBLING: 'REASSEMBLING'
});

export const ACTION = Object.freeze({
  DISINTEGRATE: 'disintegrate',
  REASSEMBLE: 'reassemble',
  TOGGLE: 'toggle',
  CANCEL: 'cancel'
});

const ID_INDEX_MASK = 0x00ffffff;

/**
 * 稳定 ID：高 8 位类别，低 24 位序号，用 Uint32 存储。
 * 不使用 Float32（24 位尾数），避免大 ID 碰撞。
 */
export function encodeStableId(category, index) {
  const c = Math.max(0, Math.min(255, Math.floor(category))) & 0xff;
  const i = Math.max(0, Math.min(ID_INDEX_MASK, Math.floor(index))) & ID_INDEX_MASK;
  return ((c * 0x1000000) + i) >>> 0;
}

/** 解码稳定 ID，返回 {category, index} */
export function decodeStableId(id) {
  const n = id >>> 0;
  return {
    category: Math.floor(n / 0x1000000),
    index: n & ID_INDEX_MASK
  };
}

/**
 * 按权重、最低配额与上限比例分配每类粒子数，总和严格等于 total。
 * @param {number} total 总数
 * @param {number[]} weights 每类权重（面积）
 * @param {number[]} minQuotas 每类最低数量
 * @param {number[]} maxRatios 每类上限占总数的比例（0..1）
 * @returns {number[]} 每类数量
 */
export function allocateCounts(total, weights, minQuotas, maxRatios) {
  const n = weights.length;
  const count = Math.max(0, Math.floor(total));
  const result = new Array(n).fill(0);
  if (count === 0 || n === 0) return result;

  const mins = minQuotas.map((q, i) => Math.min(count, Math.max(0, Math.floor(q || 0))));
  let remaining = count;
  for (let i = 0; i < n; i++) {
    result[i] = mins[i];
    remaining -= mins[i];
  }
  if (remaining <= 0) {
    // 最低配额之和超出总数：按比例压缩
    const sum = mins.reduce((a, b) => a + b, 0);
    if (sum <= 0) return result;
    let assigned = 0;
    for (let i = 0; i < n; i++) {
      result[i] = Math.floor((mins[i] / sum) * count);
      assigned += result[i];
    }
    result[0] += count - assigned;
    return result;
  }

  const caps = maxRatios.map((r, i) => Math.max(result[i], Math.floor(count * Math.min(1, Math.max(0, r == null ? 1 : r)))));
  const weightSum = weights.reduce((a, b) => a + Math.max(0, b || 0), 0);
  if (weightSum <= 0) {
    result[0] += remaining;
    return result;
  }

  // 先按权重分配，再受上限约束，多出的循环补到未满的类别
  for (let i = 0; i < n; i++) {
    const extra = Math.floor((Math.max(0, weights[i] || 0) / weightSum) * remaining);
    result[i] = Math.min(caps[i], result[i] + extra);
  }
  let used = result.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (used < count && guard++ < n * 4) {
    for (let i = 0; i < n && used < count; i++) {
      if (result[i] < caps[i]) {
        result[i]++;
        used++;
      }
    }
  }
  // 极端情况下直接补到第一类
  if (used < count) result[0] += count - used;
  return result;
}

/**
 * 状态机纯转移：返回 {state, target}；null 表示该操作在当前状态无效。
 * target: 1 = 向完全粒子态推进，0 = 向完整建筑回退。
 */
export function transitionFor(state, action) {
  switch (action) {
    case ACTION.DISINTEGRATE:
      if (state === STATE.INTACT) return { state: STATE.DISINTEGRATING, target: 1 };
      if (state === STATE.REASSEMBLING) return { state: STATE.DISINTEGRATING, target: 1 };
      return null;
    case ACTION.REASSEMBLE:
      if (state === STATE.DISINTEGRATING) return { state: STATE.REASSEMBLING, target: 0 };
      if (state === STATE.PARTICLES) return { state: STATE.REASSEMBLING, target: 0 };
      return null;
    case ACTION.TOGGLE:
      if (state === STATE.INTACT || state === STATE.REASSEMBLING) return { state: STATE.DISINTEGRATING, target: 1 };
      return { state: STATE.REASSEMBLING, target: 0 };
    case ACTION.CANCEL:
      if (state === STATE.INTACT) return null;
      return { state: STATE.REASSEMBLING, target: 0 };
    default:
      return null;
  }
}

/** 演出进度到覆盖层可见度的映射：解构时淡出，重组时恢复 */
export function showVisibilityScale(progress) {
  if (!Number.isFinite(progress)) return 1;
  return Math.max(0, Math.min(1, 1 - progress));
}

/**
 * setProgress() 直接设定进度时的状态推断。
 * 中间进度必须保留调用方已声明的方向（REASSEMBLING vs DISINTEGRATING），
 * 不能仅凭 progress 数值把重组 50% 误报为 DISINTEGRATING。
 */
export function stateForProgress(state, progress) {
  const EPS = 1e-6;
  if (progress >= 1 - EPS) return STATE.PARTICLES;
  if (progress <= EPS) return STATE.INTACT;
  return state === STATE.REASSEMBLING ? STATE.REASSEMBLING : STATE.DISINTEGRATING;
}

/** 按目标进度到达端点后的状态推进 */
export function settleState(state, progress) {
  const EPS = 1e-6;
  if (state === STATE.DISINTEGRATING && progress >= 1 - EPS) return STATE.PARTICLES;
  if (state === STATE.REASSEMBLING && progress <= EPS) return STATE.INTACT;
  return state;
}
