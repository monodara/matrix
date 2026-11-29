/**
 * Stage 6A 步骤 1：Adapter / Registry / 坐标契约测试（纯 Node，无浏览器/THREE 依赖）。
 * 真实 Generator 的验证在浏览器中进行并记录于 reports/STAGE6A_TEST_REPORT.md。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  wrapLegacyGenerator,
  normalizePlacement,
  buildingLocalToWorld,
  worldToBuildingLocal,
  buildingNormalToWorld,
  worldNormalToBuildingLocal,
  instancePointToBuildingLocal,
  instanceNormalToBuildingLocal,
  mat4Identity,
  mat4Multiply,
  mat4Invert,
  geometryPointToBuildingLocal,
  geometryNormalToBuildingLocal
} from '../src/world/legacy-adapter.js';
import { createBuildingRegistry, assertAdapterContract } from '../src/world/building-registry.js';
import { createVisibilityController } from '../src/visibility-controller.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const nearArray = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));

class MockGenerator {
  static id = 'mock';
  static displayName = 'Mock Building';
  constructor(options = {}) {
    this.options = options;
    this.data = { totalHeight: options.height || 300, id: 'mock' };
    this.generateCount = 0;
    this.disposeCount = 0;
    this.group = { name: 'mock-root', version: 0, visible: true };
    this.surfaces = [
      { name: 'body', geometry: { attributes: { position: { count: 2, array: new Float32Array([0, 0, 0, 10, 0, 0]) } } } },
      { name: 'roof', geometry: { attributes: { position: { count: 1, array: new Float32Array([0, 300, 0]) } } } }
    ];
    this.withFacade = options.withFacade !== false;
    this.withStructure = options.withStructure !== false;
    if (!this.withFacade) {
      this.sampleFacade = undefined;
      this.getFacadeMeshes = undefined;
      this.setFacadeVisible = undefined;
      this.getFacadeInfo = undefined;
    }
    if (!this.withStructure) {
      this.getTiers = undefined;
      this.getSetbackSchedule = undefined;
      this.getProfileAt = undefined;
    }
  }
  generate() {
    this.generateCount++;
    this.group = { name: 'mock-root', version: this.generateCount, visible: true };
    return this.group;
  }
  getRoot() { return this.group; }
  getStats() { return { id: 'mock', triangles: 100, vertices: 50 }; }
  getSurfaceGeometries() { return this.surfaces; }
  sampleSurface(count, seed) {
    return {
      count,
      positions: new Float32Array(count * 3),
      normals: new Float32Array(count * 3),
      surfaceIds: new Uint8Array(count),
      seed
    };
  }
  dispose() { this.disposeCount++; }
  sampleFacade(count) { return { count, positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), floors: new Float32Array(count), styles: new Float32Array(count) }; }
  getFacadeMeshes() { return { glass: {} }; }
  setFacadeVisible() { return true; }
  getFacadeInfo() { return { counts: { glass: 1 } }; }
  getTiers() { return [{ index: 0, y0: 0, y1: 3.6 }]; }
  getSetbackSchedule() { return [{ index: 0, floor: 10, y: 36 }]; }
  getProfileAt(y) { return { y, points: new Float32Array([1, 1, -1, 1]) }; }
}

function mockAdapter(options = {}) {
  const gen = new MockGenerator(options);
  return {
    gen,
    adapter: wrapLegacyGenerator(gen, {
      typeId: options.typeId || 'mock',
      displayName: 'Mock Building',
      tags: ['mock'],
      owned: options.owned === true
    })
  };
}

test('坐标：Building Local ↔ World 往返一致（平移 + Y 旋转）', () => {
  const placement = normalizePlacement({ position: [100, 5, -20], rotationY: Math.PI / 2 });
  const local = [3, 7, -4];
  const world = buildingLocalToWorld(local, placement);
  assert.ok(nearArray(worldToBuildingLocal(world, placement), local));
  const normal = [1, 0, 0];
  const worldNormal = buildingNormalToWorld(normal, placement);
  assert.ok(nearArray(worldNormalToBuildingLocal(worldNormal, placement), normal));
  assert.ok(nearArray(buildingNormalToWorld([0, 1, 0], placement), [0, 1, 0]));
});

test('坐标：instanceMatrix 点/法线转换规则（含非均匀缩放的实例矩阵）', () => {
  // 列主序：X=(2,0,0), Y=(0,1,0), Z=(0,0,1), O=(10,0,-5)
  const m = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, -5, 1];
  assert.ok(nearArray(instancePointToBuildingLocal([1, 2, 3], m), [12, 2, -2]));
  // 逆转置：X 方向法线应缩放为 1/2
  assert.ok(nearArray(instanceNormalToBuildingLocal([1, 0, 0], m), [0.5, 0, 0]));
  assert.ok(nearArray(instanceNormalToBuildingLocal([0, 1, 0], m), [0, 1, 0]));
  assert.throws(() => instanceNormalToBuildingLocal([1, 0, 0], new Array(16).fill(0)), /不可逆/);
});

test('坐标：首版拒绝非均匀缩放与非有限位置', () => {
  assert.throws(() => normalizePlacement({ scale: [2, 1, 1] }), /不支持缩放/);
  assert.throws(() => normalizePlacement({ position: [0, NaN, 0] }), /有限数字/);
  const p = normalizePlacement();
  assert.deepEqual(p.position, [0, 0, 0]);
  assert.equal(p.rotationY, 0);
});

test('Adapter：有幕墙/有楼层数据时声明对应能力并暴露方法', () => {
  const { adapter } = mockAdapter();
  assert.equal(adapter.capabilities.facade, true);
  assert.equal(adapter.capabilities.structure, true);
  assert.equal(adapter.capabilities.night, false);
  assert.equal(adapter.capabilities.wireframe, false);
  assert.equal(typeof adapter.sampleFacade, 'function');
  assert.equal(typeof adapter.getTiers, 'function');
  assert.ok(Object.isFrozen(adapter.capabilities));
  assert.equal(adapter.getHeight(), 300);
  assert.deepEqual(adapter.getBounds(), { min: [0, 0, 0], max: [10, 300, 0] });
  const bounds = adapter.getBounds();
  bounds.min[0] = 999;
  assert.equal(adapter.getBounds().min[0], 0, 'getBounds 必须返回新对象');
  const surfaces = adapter.getSurfaces();
  surfaces.pop();
  assert.equal(adapter.getSurfaces().length, 2, 'getSurfaces 必须返回数组拷贝');
  assert.equal(adapter.sampleSurface(4, 7).count, 4);
});

test('Adapter：无幕墙/无楼层数据时能力为 false 且可选方法不存在', () => {
  const { adapter } = mockAdapter({ withFacade: false, withStructure: false });
  assert.equal(adapter.capabilities.facade, false);
  assert.equal(adapter.capabilities.structure, false);
  assert.equal(adapter.sampleFacade, undefined);
  assert.equal(adapter.getTiers, undefined);
  assert.equal(adapter.getNightProfile, undefined);
  assert.equal(adapter.getWireframe, undefined);
  assert.doesNotThrow(() => assertAdapterContract(adapter));
});

test('Adapter：重复 generate 与重复 dispose 幂等', () => {
  const { gen, adapter } = mockAdapter({ owned: true });
  const first = adapter.generate();
  const second = adapter.generate();
  assert.equal(gen.generateCount, 2);
  assert.notEqual(first, second);
  assert.equal(adapter.getRoot().version, 2);
  adapter.dispose();
  adapter.dispose();
  assert.equal(gen.disposeCount, 1);
});

test('Registry：类型注册、查询、重复注册保护与契约校验', () => {
  const registry = createBuildingRegistry();
  const factory = () => mockAdapter({ owned: true }).adapter;
  const def = registry.register({ typeId: 'mock', displayName: 'Mock', tags: ['mock'], factory, defaultParams: { height: 300 } });
  assert.equal(registry.get('mock'), def);
  assert.equal(registry.has('mock'), true);
  assert.equal(registry.list().length, 1);
  assert.throws(() => registry.register({ typeId: 'mock', factory }), /重复注册/);
  assert.throws(() => registry.register({ typeId: '', factory }), /typeId/);
  assert.throws(() => registry.create('missing'), /未注册/);
  const { getBounds, ...rest } = mockAdapter({ owned: true }).adapter;
  assert.equal(typeof getBounds, 'function');
  assert.throws(() => assertAdapterContract(rest), /getBounds/);
});

test('Registry：同类型多实例独立状态、不同摆放与共享类型工厂', () => {
  const registry = createBuildingRegistry();
  let factoryCalls = 0;
  const factory = (opts) => {
    factoryCalls++;
    return mockAdapter({ ...opts, owned: true }).adapter;
  };
  const def = registry.register({ typeId: 'mock', factory });
  const a = registry.create('mock', { placement: { position: [0, 0, 0], rotationY: 0 } });
  const b = registry.create('mock', { placement: { position: [50, 0, 0], rotationY: Math.PI / 2 } });
  assert.notEqual(a.instanceId, b.instanceId);
  assert.notEqual(a.adapter, b.adapter);
  assert.notEqual(a.placement, b.placement);
  assert.deepEqual(a.placement.position, [0, 0, 0]);
  assert.deepEqual(b.placement.position, [50, 0, 0]);
  assert.equal(b.placement.rotationY, Math.PI / 2);
  assert.equal(factoryCalls, 2);
  assert.equal(registry.get('mock'), def, '类型定义共享');

  const genA = a.adapter;
  const genB = b.adapter;
  assert.notEqual(genA, genB, '实例状态独立');
  a.dispose();
  assert.equal(a.disposed, true);
  assert.equal(b.disposed, false);
  a.dispose();
  assert.equal(b.disposed, false);
  assert.throws(() => registry.create('mock', { instanceId: a.instanceId }), /instanceId 重复/);
});

test('坐标完整链：inverseBuildingMatrixWorld × mesh.matrixWorld × instanceMatrix', () => {
  const t = mat4Identity().slice();
  t[12] = 10; t[13] = 20; t[14] = 30;
  const inv = mat4Invert(t);
  const back = mat4Multiply(t, inv);
  assert.ok(Array.from(back).every((v, i) => near(v, mat4Identity()[i])));

  // building: R_y(90°) + 平移 100；mesh: 局部平移 5；instance: X 缩放 3
  const c = 0, s = 1;
  const building = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 100, 0, 0, 1];
  const meshLocal = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
  const meshWorld = mat4Multiply(building, meshLocal); // mesh.matrixWorld 必须是世界矩阵
  const instance = [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.ok(nearArray(geometryPointToBuildingLocal([1, 0, 0], building, meshWorld, instance), [8, 0, 0]));
  assert.ok(nearArray(geometryNormalToBuildingLocal([1, 0, 0], building, meshWorld, instance), [1 / 3, 0, 0]));
  // 非实例几何省略 instanceMatrix
  assert.ok(nearArray(geometryPointToBuildingLocal([1, 0, 0], building, meshWorld, null), [6, 0, 0]));
});

test('Bounds：80 m 保守边界仅 Burj 专用，通用建筑默认从几何计算', () => {
  const generic = mockAdapter();
  assert.deepEqual(generic.adapter.getBounds(), { min: [0, 0, 0], max: [10, 300, 0] });
  const burj = mockAdapter({ typeId: 'burj-khalifa' });
  assert.deepEqual(burj.adapter.getBounds(), { min: [-80, 0, -80], max: [80, 300, 80] });
  const precise = generic.adapter.getBounds({ precise: true });
  assert.deepEqual(precise, { min: [0, 0, 0], max: [10, 300, 0] });
  const mutated = generic.adapter.getBounds({ precise: true });
  mutated.max[1] = 0;
  assert.equal(generic.adapter.getBounds({ precise: true }).max[1], 300);
});

test('所有权：owned 负责 Generator，borrowed 不得释放外部 Generator', () => {
  const shared = new MockGenerator();
  const b1 = wrapLegacyGenerator(shared, { typeId: 'mock' });
  const b2 = wrapLegacyGenerator(shared, { typeId: 'mock' });
  assert.equal(b1.ownership, 'borrowed');
  assert.equal(b2.ownership, 'borrowed');
  b1.dispose(); b1.dispose(); b2.dispose();
  assert.equal(shared.disposeCount, 0, '借用型 Adapter 不得释放外部 Generator');

  const ownGen = new MockGenerator();
  const owned = wrapLegacyGenerator(ownGen, { typeId: 'mock', owned: true });
  assert.equal(owned.ownership, 'owned');
  assert.equal(owned.ownsGenerator, true);
  owned.dispose(); owned.dispose();
  assert.equal(ownGen.disposeCount, 1, 'owned dispose 幂等');

  assert.throws(() => wrapLegacyGenerator(ownGen, { typeId: 'mock', owned: true }), /已被另一个拥有型 Adapter 拥有/);
  assert.doesNotThrow(() => wrapLegacyGenerator(ownGen, { typeId: 'mock' }));
});

test('Registry：工厂失败后 instanceId 可重新使用', () => {
  const registry = createBuildingRegistry();
  let fail = true;
  registry.register({
    typeId: 'flaky',
    factory: () => {
      if (fail) throw new Error('factory failed');
      return wrapLegacyGenerator(new MockGenerator(), { typeId: 'flaky', owned: true });
    }
  });
  assert.throws(() => registry.create('flaky', { instanceId: 'same#id' }), /factory failed/);
  fail = false;
  const inst = registry.create('flaky', { instanceId: 'same#id' });
  assert.equal(inst.instanceId, 'same#id');
});

test('可见性：模式/调试/演出三个标志独立，演出隐藏 root 不影响粒子对象', () => {
  const gen = new MockGenerator();
  const v = createVisibilityController(gen);
  assert.equal(gen.group.visible, true);
  v.setShowVisible(false);
  assert.equal(gen.group.visible, false);
  v.setModeVisible(false);
  v.setDebugVisible(false);
  v.setModeVisible(true);
  v.setDebugVisible(true);
  assert.equal(gen.group.visible, false, '演出标志仍为 false');
  v.setShowVisible(true);
  assert.equal(gen.group.visible, true);
  assert.equal(v.visible, true);
});

test('可见性：三个标志的全部 8 种组合', () => {
  const gen = new MockGenerator();
  const v = createVisibilityController(gen);
  const rows = [];
  for (let mask = 0; mask < 8; mask++) {
    const m = !!(mask & 1), d = !!(mask & 2), s = !!(mask & 4);
    v.setModeVisible(m); v.setDebugVisible(d); v.setShowVisible(s);
    const expected = m && d && s;
    assert.equal(gen.group.visible, expected, `mask=${mask}`);
    rows.push({ mask, mode: m, debug: d, show: s, visible: expected });
  }
  assert.equal(rows.length, 8);
});

test('Registry：声明可选能力但缺少方法时拒绝创建', () => {
  const registry = createBuildingRegistry();
  registry.register({
    typeId: 'broken',
    factory: () => {
      const adapter = mockAdapter({ owned: true }).adapter;
      const broken = { ...adapter, capabilities: { ...adapter.capabilities, night: true } };
      return broken;
    }
  });
  assert.throws(() => registry.create('broken'), /getNightProfile/);
});
