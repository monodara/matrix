import test from 'node:test';
import assert from 'node:assert/strict';
import { createBuildingRuntime } from '../src/world/building-runtime.js';

function mockAdapter() {
  return {
    getRoot: () => ({ name: 'root' }),
    getHeight: () => 828,
    getSurfaces: () => [{ name: 'tower', geometry: {} }],
    sampleSurface: (n) => ({ count: n }),
    getStats: () => ({ triangles: 751208 }),
    dispose() { this.disposed = true; },
    sampleFacade: () => ({}),
    getFacadeMeshes: () => ({ glass: {} }),
    setFacadeVisible() {},
    getFacadeInfo: () => ({}),
    getTiers: () => [],
    getSetbackSchedule: () => [],
    getProfileAt: () => null
  };
}

test('Building Runtime 只从 Adapter 公共接口派生，不读取 Generator 私有字段', () => {
  const adapter = mockAdapter();
  const runtime = createBuildingRuntime(adapter, 'burj-main');
  assert.deepEqual(runtime.data, { id: 'burj-main', totalHeight: 828, measuredHeight: 828 });
  assert.deepEqual(runtime.getSurfaceGeometries(), [{ name: 'tower', geometry: {} }]);
  assert.equal(runtime.sampleSurface(5).count, 5);
  assert.equal(runtime.getStats().triangles, 751208);
  assert.equal(typeof runtime.sampleFacade, 'function');
  assert.equal(typeof runtime.getProfileAt, 'function');
  runtime.dispose();
  assert.equal(adapter.disposed, true);
});

test('Building Runtime 拒绝非法 Adapter', () => {
  assert.throws(() => createBuildingRuntime(null, 'x'), TypeError);
  assert.throws(() => createBuildingRuntime({}, 'x'), TypeError);
});
