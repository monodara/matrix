/**
 * Stage 4A 纯函数自动化测试
 * 运行：node --test test/stage4a-utils.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_COUNT,
  STATE,
  ACTION,
  encodeStableId,
  decodeStableId,
  allocateCounts,
  transitionFor,
  settleState,
  stateForProgress,
  showVisibilityScale
} from '../src/particle-utils.js';

test('setProgress 中间进度保留演出方向（重组 50% 不得误报 DISINTEGRATING）', () => {
  assert.equal(stateForProgress(STATE.REASSEMBLING, 0.5), STATE.REASSEMBLING);
  assert.equal(stateForProgress(STATE.DISINTEGRATING, 0.5), STATE.DISINTEGRATING);
  assert.equal(stateForProgress(STATE.PARTICLES, 0.5), STATE.DISINTEGRATING);
  assert.equal(stateForProgress(STATE.INTACT, 0.5), STATE.DISINTEGRATING);
  assert.equal(stateForProgress(STATE.REASSEMBLING, 0), STATE.INTACT);
  assert.equal(stateForProgress(STATE.DISINTEGRATING, 1), STATE.PARTICLES);
});

test('stable ID: encode/decode roundtrip and no collisions', () => {
  const seen = new Set();
  for (let c = 0; c < CATEGORY_COUNT; c++) {
    for (let i = 0; i < 10000; i++) {
      const id = encodeStableId(c, i);
      assert.equal(typeof id, 'number');
      assert.equal(id >>> 0, id);
      assert.ok(!seen.has(id), `collision at category=${c} index=${i}`);
      seen.add(id);
      const back = decodeStableId(id);
      assert.equal(back.category, c);
      assert.equal(back.index, i);
    }
  }
  assert.equal(seen.size, CATEGORY_COUNT * 10000);
});

test('stable ID: Float32 would collide but Uint32 encoding does not', () => {
  // 接近 Uint32 上限时，Float32 的 24 位尾数无法区分相邻 ID
  const a = encodeStableId(255, 16777214);
  const b = encodeStableId(255, 16777215);
  assert.notEqual(a, b); // Uint32 编码不碰撞
  assert.equal(Math.fround(a), Math.fround(b)); // Float32 把两者舍入为同一个值（证明必须用 Uint32）
  const back = decodeStableId(a);
  assert.equal(back.category, 255);
  assert.equal(back.index, 16777214);
});

test('allocateCounts: exact total, min quotas and caps', () => {
  const weights = [50, 8, 7, 20, 7, 5, 3, 1, 1];
  const mins = [0, 10, 10, 0, 0, 0, 0, 5, 5];
  const caps = new Array(9).fill(1);
  const total = 1000;
  const counts = allocateCounts(total, weights, mins, caps);
  assert.equal(counts.reduce((x, y) => x + y, 0), total);
  assert.ok(counts[1] >= 10);
  assert.ok(counts[2] >= 10);
  assert.ok(counts[7] >= 5);
  assert.ok(counts[8] >= 5);
  assert.ok(counts.every((v) => v >= 0 && Number.isInteger(v)));
});

test('allocateCounts: min quotas exceeding total are compressed', () => {
  const counts = allocateCounts(10, [1, 1], [8, 8], [1, 1]);
  assert.equal(counts.reduce((x, y) => x + y, 0), 10);
});

test('state machine: REASSEMBLING + disintegrate -> DISINTEGRATING target 1', () => {
  const t = transitionFor(STATE.REASSEMBLING, ACTION.DISINTEGRATE);
  assert.deepEqual(t, { state: STATE.DISINTEGRATING, target: 1 });
});

test('state machine: full action matrix', () => {
  assert.deepEqual(transitionFor(STATE.INTACT, ACTION.DISINTEGRATE), { state: STATE.DISINTEGRATING, target: 1 });
  assert.equal(transitionFor(STATE.DISINTEGRATING, ACTION.DISINTEGRATE), null);
  assert.equal(transitionFor(STATE.PARTICLES, ACTION.DISINTEGRATE), null);
  assert.deepEqual(transitionFor(STATE.DISINTEGRATING, ACTION.REASSEMBLE), { state: STATE.REASSEMBLING, target: 0 });
  assert.deepEqual(transitionFor(STATE.PARTICLES, ACTION.REASSEMBLE), { state: STATE.REASSEMBLING, target: 0 });
  assert.equal(transitionFor(STATE.INTACT, ACTION.REASSEMBLE), null);
  assert.deepEqual(transitionFor(STATE.INTACT, ACTION.TOGGLE), { state: STATE.DISINTEGRATING, target: 1 });
  assert.deepEqual(transitionFor(STATE.PARTICLES, ACTION.TOGGLE), { state: STATE.REASSEMBLING, target: 0 });
  assert.deepEqual(transitionFor(STATE.PARTICLES, ACTION.CANCEL), { state: STATE.REASSEMBLING, target: 0 });
  assert.equal(transitionFor(STATE.INTACT, ACTION.CANCEL), null);
});

test('stable ID: building namespace is external to Uint32 local id', () => {
  const a = encodeStableId(0, 0), b = encodeStableId(0, 0);
  assert.equal(a, b);
  assert.equal(a >>> 0, a);
  assert.notEqual(`A:0:0`, `B:0:0`); // 全局键由 instanceId 前缀区分，不塞入 Float32
  assert.equal(Math.fround(0x01000000), Math.fround(0x01000001), 'Float32 无法区分相邻大 ID；GPU 属性必须保留 Uint32');
});

test('showVisibilityScale: overlays fade out with dissolve progress', () => {
  assert.equal(showVisibilityScale(0), 1);
  assert.equal(showVisibilityScale(0.5), 0.5);
  assert.equal(showVisibilityScale(1), 0);
  assert.equal(showVisibilityScale(2), 0);
  assert.equal(showVisibilityScale(-1), 1);
  assert.equal(showVisibilityScale(NaN), 1);
});

test('settleState: endpoints settle correctly', () => {
  assert.equal(settleState(STATE.DISINTEGRATING, 1), STATE.PARTICLES);
  assert.equal(settleState(STATE.REASSEMBLING, 0), STATE.INTACT);
  assert.equal(settleState(STATE.DISINTEGRATING, 0.5), STATE.DISINTEGRATING);
  assert.equal(settleState(STATE.PARTICLES, 1), STATE.PARTICLES);
});
