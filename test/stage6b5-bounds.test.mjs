import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBounds, transformBuildingBounds, aggregateBounds,
  boundsCenter, boundsSize, cameraFraming, particleAnimationBounds
} from '../src/world/bounds.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearArr = (a, b) => a.length === b.length && a.every((v, i) => near(v, b[i]));

test('normalizeBounds rejects invalid input and orders min/max', () => {
  assert.equal(normalizeBounds(null), null);
  assert.equal(normalizeBounds({ min: [0, 0], max: [1, 1, 1] }), null);
  assert.equal(normalizeBounds({ min: [0, NaN, 0], max: [1, 1, 1] }), null);
  assert.deepEqual(normalizeBounds({ min: [1, 0, 1], max: [0, 2, 0] }), { min: [0, 0, 0], max: [1, 2, 1] });
});

test('building local -> world AABB includes full Y rotation, not just center translation', () => {
  const local = { min: [-10, 0, -20], max: [10, 80, 20] };
  const w = transformBuildingBounds(local, { position: [1000, 5, -50], rotationY: Math.PI / 2 });
  assert.ok(nearArr(w.min, [980, 5, -60]));
  assert.ok(nearArr(w.max, [1020, 85, -40]));
  const zero = transformBuildingBounds(local);
  assert.deepEqual(zero, local);
  assert.equal(transformBuildingBounds(null, {}), null);
});

test('aggregate bounds: two far buildings, empty and invalid inputs', () => {
  const a = transformBuildingBounds({ min: [-10, 0, -10], max: [10, 100, 10] }, { position: [1000, 0, 0] });
  const b = transformBuildingBounds({ min: [-5, -20, -5], max: [5, 60, 5] }, { position: [-1000, 0, 0], rotationY: Math.PI / 2 });
  const agg = aggregateBounds([a, null, b]);
  assert.ok(nearArr(agg.min, [-1005, -20, -10]));
  assert.ok(nearArr(agg.max, [1010, 100, 10]));
  assert.equal(aggregateBounds([]), null);
  assert.equal(aggregateBounds([null, { min: [0], max: [1] }]), null);
  assert.deepEqual(boundsCenter({ min: [0, 0, 0], max: [10, 20, 30] }), [5, 10, 15]);
  assert.deepEqual(boundsSize({ min: [0, 0, 0], max: [10, 20, 30] }), [10, 20, 30]);
});

test('camera framing uses aspect ratio and does not mutate input', () => {
  const b = { min: [-20, 0, -20], max: [20, 100, 20] };
  const wide = cameraFraming(b, 16 / 9, 40);
  const tall = cameraFraming(b, 9 / 16, 40);
  assert.ok(wide && tall);
  assert.ok(wide.distance > 0 && tall.distance > 0);
  assert.deepEqual(b, { min: [-20, 0, -20], max: [20, 100, 20] });
  assert.equal(cameraFraming(null), null);
});

test('particle animation bounds are separate from building bounds', () => {
  const b = { min: [-10, 0, -10], max: [10, 80, 10] };
  const p = particleAnimationBounds(b, 100, 200);
  assert.deepEqual(p, { min: [-310, -300, -310], max: [310, 380, 310] });
  assert.notDeepEqual(p, b);
});
