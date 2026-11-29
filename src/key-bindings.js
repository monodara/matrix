/**
 * src/key-bindings.js
 * Stage 5 键盘映射（纯函数，无 THREE / DOM 依赖，便于 Node 测试）。
 *
 * 历史缺陷：数字键 1–4 既用于四模式切换，又用于粒子类别过滤，
 * 导致按 2 进入 Night 时把过滤器设为 2（podium），按 1 回 Day 时设为 1（spire），
 * 解构时只剩尖塔粒子。本模块把两类用途显式分离：
 *   - 裸数字 1–4：模式
 *   - 裸数字 0 / 5–9：类别过滤（兼容原有习惯）
 *   - Shift + 数字 0–8：类别过滤（覆盖 1–4，9 / Shift+9 取消过滤）
 */

const MODE_BY_DIGIT = Object.freeze({ '1': 'DAY', '2': 'NIGHT', '3': 'GEOMETRY', '4': 'MATRIX' });

function digitOf(e) {
  if (typeof e?.code === 'string') {
    const m = /^Digit([0-9])$/.exec(e.code);
    if (m) return m[1];
  }
  const key = typeof e?.key === 'string' ? e.key : '';
  return /^[0-9]$/.test(key) ? key : null;
}

/** 返回要切换的模式名，或 null（该按键不是模式键）。 */
export function modeFromKeyEvent(e) {
  const digit = digitOf(e);
  if (!digit || e?.shiftKey) return null;
  return MODE_BY_DIGIT[digit] ?? null;
}

/**
 * 返回粒子类别过滤动作。
 * @returns {{active:boolean, value:number|null}} active=false 表示该键不控制过滤；value=null 表示取消过滤。
 */
export function categoryFilterFromKeyEvent(e) {
  const digit = digitOf(e);
  if (!digit) return { active: false, value: null };
  const n = Number(digit);
  if (!e?.shiftKey && n >= 1 && n <= 4) return { active: false, value: null }; // 保留给模式
  return { active: true, value: n === 9 ? null : n };
}
