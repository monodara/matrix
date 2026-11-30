/**
 * src/world/world-shell.js
 * Stage 6D.1：多建筑实例管理 WorldShell。
 *
 * 唯一 Renderer / Scene / Camera / Controls / 主循环由 AppShell 持有；
 * WorldShell 是建筑实例集合与全局环境的唯一所有者。
 * 每栋建筑拥有独立 instanceId / root / Adapter / Generator / Runtime /
 * ModeController / Matrix / Particle / Dissolve / Visibility / Bounds / 生命周期。
 *
 * 本阶段不实现全局模式传播、错峰演出调度、LOD、粒子预算或建筑选择。
 */

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { BUILDING_GENERATORS } from '../burj-generator-stage2-final.js';
import { AppShell, formatInt, setText } from '../app-shell.js';
import { createMatrixEffect } from '../matrix-effect.js';
import { createParticleSystem } from '../particle-system.js';
import { createVisibilityController } from '../visibility-controller.js';
import {
  createModeController, createLegacyEnvironmentAdapter, MODE
} from '../mode-controller.js';
import { modeFromKeyEvent, categoryFilterFromKeyEvent } from '../key-bindings.js';
import { createBuildingRegistry } from './building-registry.js';
import { wrapLegacyGenerator, normalizePlacement } from './legacy-adapter.js';
import { transformBuildingBounds, aggregateBounds } from './bounds.js';
import { createBuildingRuntime } from './building-runtime.js';
import { createBurjVisualProvider } from './burj-visual-provider.js';
import { MOCK_GENERATORS } from './mock-building.js';

const DEBUG_VIEWS = ['building', 'particles', 'both', 'scattered'];
const MODE_LABEL = Object.freeze({
  [MODE.DAY]: 'WORLD · DAY',
  [MODE.NIGHT]: 'WORLD · NIGHT',
  [MODE.GEOMETRY]: 'WORLD · GEOMETRY',
  [MODE.MATRIX]: 'WORLD · MATRIX'
});

function numberOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

export class WorldShell {
  constructor(options = {}) {
    this.options = options || {};
    this.seed = numberOr(this.options.seed, CONFIG.seed);
    this.quality = this.options.quality || 'mid';
    this.worldEnvironmentSync = this.options.worldEnvironmentSync !== false;
    this.autoFit = this.options.autoFit === true;

    this.registry = createBuildingRegistry();
    this.generators = new Map();
    this.buildings = new Map(); // instanceId → record（唯一建筑状态来源）
    this.initialBuildings = Array.isArray(this.options.initialBuildings)
      ? this.options.initialBuildings.slice()
      : null;
    this.activeId = null;
    this.app = null;
    this.environment = null;
    this.shadowController = null;
    this.debugView = 'both';
    this.colorByCategory = false;
    this.disposed = false;
    this._registerTypes();
  }

  /** 构造 AppShell（不调用 init）；由 boot() 负责 init 与错误兜底。 */
  createApp(container) {
    const initial = this.initialBuildings || [{
      typeId: 'burj-khalifa',
      instanceId: 'burj-main',
      placement: { position: [0, 0, 0], rotationY: 0 }
    }];
    for (const def of initial) this.addBuilding(def.typeId, def, false);

    const settings = {
      render: { ...CONFIG.render },
      environment: { ...CONFIG.environment },
      camera: { ...CONFIG.camera },
      site: { ...CONFIG.site },
      geometry: { ...CONFIG.geometry }
    };
    if (this.autoFit) {
      settings.camera.autoFit = true;
      settings.camera.framing = { padding: 1.8 };
    }
    settings.shadow = this._computeShadowConfig();

    this.app = new AppShell(container, {
      setup: (app) => this._setup(app),
      update: (app, dt) => this._update(app, dt),
      keyDown: (app, e) => this._keyDown(app, e),
      hudMode: () => MODE_LABEL[this.active()?.modeController?.mode] || MODE_LABEL[MODE.DAY],
      hudStage: (app) => this._hudStage(app),
      resize: () => {},
      dispose: () => this._disposeAll()
    }, {
      generic: true,
      buildings: this._descriptors(),
      settings,
      statsProvider: () => {
        const s = this.getStats();
        return {
          height: s.worldBounds ? s.worldBounds.max[1] : 0,
          setbacks: Array.from(this.buildings.values()).reduce((n, r) => n + (r.stats?.setbacks || 0), 0),
          modelTris: s.aggregate.triangles
        };
      }
    });
    return this.app;
  }

  /* ---------------------------------------------------------------- */
  /* 类型注册与实例创建                                                */
  /* ---------------------------------------------------------------- */
  _registerTypes() {
    this.registry.register({
      typeId: 'burj-khalifa',
      displayName: BUILDING_GENERATORS['burj-khalifa']?.displayName || 'Burj Khalifa',
      ownsInstances: true,
      factory: ({ instanceId, seed, radialSegments }) => {
        const Generator = BUILDING_GENERATORS['burj-khalifa'];
        if (!Generator) throw new Error('未注册的生成器类型：burj-khalifa');
        const generator = new Generator({
          seed: numberOr(seed, this.seed),
          radialSegments: numberOr(radialSegments, CONFIG.geometry.radialSegments)
        });
        this.generators.set(instanceId, generator);
        return wrapLegacyGenerator(generator, {
          typeId: 'burj-khalifa', displayName: Generator.displayName, owned: true
        });
      }
    });
    for (const [typeId, factory] of Object.entries(MOCK_GENERATORS)) {
      this.registry.register({
        typeId,
        displayName: typeId,
        ownsInstances: true,
        factory: ({ instanceId, ...params }) => {
          const generator = factory(params);
          this.generators.set(instanceId, generator);
          return wrapLegacyGenerator(generator, { typeId, owned: true });
        }
      });
    }
  }

  /**
   * 创建建筑实例。失败时不留下半初始化实例：Registry 记录与 Generator 均回滚。
   * @returns {object} 建筑公共视图
   */
  addBuilding(typeId, options = {}, attachNow = true) {
    if (this.disposed) throw new Error('WorldShell 已销毁');
    const instanceId = options.instanceId;
    if (!instanceId) throw new TypeError('addBuilding 需要 instanceId');
    if (this.buildings.has(instanceId)) throw new Error(`instanceId 重复：${instanceId}`);
    const placement = normalizePlacement(options.placement || { position: [0, 0, 0], rotationY: 0 });
    const seed = numberOr(options.seed, this.seed);
    let instance = null;
    let record = null;
    try {
      instance = this.registry.create(typeId, {
        ...options,
        instanceId,
        placement,
        seed,
        radialSegments: numberOr(options.radialSegments, CONFIG.geometry.radialSegments)
      });
      const adapter = instance.adapter;
      const generator = this.generators.get(instanceId);
      if (!generator) throw new Error('Registry 工厂未创建 Generator');
      const built = adapter.generate();
      if (!built) throw new Error(`${typeId}.generate() 未返回建筑 root`);
      const runtime = createBuildingRuntime(adapter, instanceId);

      // Building Local Bounds 必须在 built 挂到已摆放 root 之前缓存；
      // 之后 placement 变化只重算 World Bounds，Local 缓存保持不变（除非显式 invalidate）。
      const localBounds = adapter.getBounds({ precise: true });
      const worldBounds = transformBuildingBounds(localBounds, placement);
      const stats = adapter.getStats() || {};
      const height = adapter.getHeight();
      const baseY = placement.position[1];

      const root = new THREE.Group();
      root.name = `building-${instanceId}`;
      root.add(built);
      root.position.fromArray(placement.position);
      root.rotation.y = placement.rotationY;
      root.updateMatrixWorld(true);

      const building = {
        root,
        adapter,
        instanceId,
        placement,
        surfaces: adapter.getSurfaces(),
        bounds: localBounds,
        height,
        baseY,
        visualProvider: typeId === 'burj-khalifa' ? createBurjVisualProvider(generator) : null,
        nightProfile: typeof generator.getNightProfile === 'function' ? generator.getNightProfile() : null,
        wireframe: typeof generator.getWireframe === 'function' ? generator.getWireframe() : null,
        getFacadeVisible: () => {
          const meshes = runtime.getFacadeMeshes?.() || null;
          const first = meshes && (meshes.glass || meshes[Object.keys(meshes)[0]]);
          return first?.parent?.visible ?? true;
        },
        setFacadeVisible: (value) => { runtime.setFacadeVisible?.(value); }
      };

      record = {
        instance, adapter, runtime, generator, root, building,
        instanceId, typeId, placement, localBounds, worldBounds,
        stats, height, baseY, seed,
        visibility: null, matrix: null, particles: null, modeController: null,
        particlesStarted: false, disposed: false
      };
      this.buildings.set(instanceId, record);
      if (!this.activeId) this.activeId = instanceId;
      if (this.app && attachNow) this._attachEffects(record);
      if (this.app) this._syncWorld();
      return this._view(record);
    } catch (err) {
      if (record) this.buildings.delete(instanceId);
      if (instance && !instance.disposed) instance.dispose();
      this.generators.delete(instanceId);
      if (this.activeId === instanceId) this.activeId = null;
      throw err;
    }
  }

  removeBuilding(instanceId) {
    const record = this.buildings.get(instanceId);
    if (!record) return false;
    this._detachEffects(record);
    if (record.root.parent) record.root.parent.remove(record.root);
    if (!record.instance.disposed) record.instance.dispose();
    this.generators.delete(instanceId);
    this.buildings.delete(instanceId);
    if (this.activeId === instanceId) {
      this.activeId = this.buildings.keys().next().value || null;
    }
    if (this.app) this._syncWorld();
    return true;
  }

  getBuilding(instanceId) {
    const record = this.buildings.get(instanceId);
    return record ? this._view(record) : null;
  }

  hasBuilding(instanceId) { return this.buildings.has(instanceId); }

  listBuildings() { return Array.from(this.buildings.values(), (r) => this._view(r)); }

  active() { return this.buildings.get(this.activeId) || null; }

  setActiveBuilding(instanceId) {
    if (!this.buildings.has(instanceId)) return false;
    this.activeId = instanceId;
    this._syncDebugGlobals();
    return true;
  }

  /** 建筑公共视图：getters 全部回指唯一 record，不复制状态。 */
  _view(record) {
    const view = {
      get instanceId() { return record.instanceId; },
      get typeId() { return record.typeId; },
      get placement() { return record.placement; },
      get root() { return record.root; },
      get adapter() { return record.adapter; },
      get runtime() { return record.runtime; },
      get building() { return record.building; },
      get localBounds() { return record.localBounds; },
      get worldBounds() { return record.worldBounds; },
      get height() { return record.height; },
      get baseY() { return record.baseY; },
      get stats() { return record.stats; },
      get mode() { return record.modeController?.mode ?? MODE.DAY; },
      get showLock() { return record.modeController?.showLock ?? false; },
      get transition() { return record.particles; },
      get particles() { return record.particles; },
      get matrix() { return record.matrix; },
      get modeController() { return record.modeController; },
      get visibility() { return record.visibility; },
      get disposed() { return record.disposed; },
      setMode: (mode) => this.setBuildingMode(record.instanceId, mode),
      show: () => this.toggleShow(record.instanceId),
      reassemble: () => this.reassembleBuilding(record.instanceId),
      cancel: () => this.cancelBuilding(record.instanceId)
    };
    return Object.freeze(view);
  }

  /* ---------------------------------------------------------------- */
  /* 建筑运行时的装配与释放                                            */
  /* ---------------------------------------------------------------- */
  _setup(app) {
    if (this.disposed) return;
    const scene = app.scene;
    const sun = scene.getObjectByName('sun');
    const sky = scene.getObjectByName('sky');

    // 全局环境唯一写入者：WorldShell 持有的适配器。
    const env = createLegacyEnvironmentAdapter({ scene, renderer: app.renderer, sky, sun });
    const base = env.snapshot();
    let worldEnvMode = MODE.DAY;
    this.environment = {
      snapshot: () => env.snapshot(),
      apply: (from, to, t) => env.apply(from, to, t),
      presets: {
        [MODE.DAY]: { ...base },
        [MODE.NIGHT]: { ...base, background: new THREE.Color(0x050b18), environment: null, exposure: 0.55, sky: false, shadow: false },
        [MODE.GEOMETRY]: { ...base, background: new THREE.Color(0x0a1016), environment: null, exposure: 0.3, sky: false, shadow: false },
        [MODE.MATRIX]: { ...base, background: new THREE.Color(0x020806), environment: null, exposure: 0.18, sky: false, shadow: false }
      },
      requestMode: (mode) => { if (this.environment.presets[mode]) worldEnvMode = mode; },
      get mode() { return worldEnvMode; }
    };

    // 全局阴影引用计数：多个建筑的 Dissolve 各自持有 token。
    const holders = new Set();
    this.shadowController = {
      acquire: (token) => {
        holders.add(token);
        if (holders.size === 1 && sun) {
          sun.castShadow = false;
          app.renderer.shadowMap.needsUpdate = true;
        }
      },
      release: (token) => {
        if (!holders.delete(token) || holders.size) return;
        const preset = this.environment.presets[this.environment.mode] || {};
        const desired = preset.shadow ?? preset.sunShadow ?? false;
        if (sun && sun.castShadow !== desired) {
          sun.castShadow = desired;
          app.renderer.shadowMap.needsUpdate = true;
        }
      },
      get holders() { return holders.size; }
    };

    for (const record of this.buildings.values()) this._attachEffects(record);
    this._syncDebugGlobals();
  }

  _attachEffects(record) {
    if (record.disposed || record.modeController || !this.app) return;
    const { scene, renderer } = this.app;
    if (record.root.parent !== scene) scene.add(record.root);
    record.visibility = createVisibilityController({ group: record.root });
    record.matrix = createMatrixEffect({
      scene, generator: record.runtime, building: record.building,
      options: { seed: record.seed }
    });
    record.particles = createParticleSystem({
      scene, generator: record.runtime, building: record.building,
      renderer, matrix: record.matrix, visibility: record.visibility,
      options: {
        quality: this.quality,
        seed: record.seed,
        shadowController: this.shadowController
      }
    });
    const environment = this.worldEnvironmentSync
      ? this.environment
      : { snapshot: () => ({}), apply() {}, presets: null };
    record.modeController = createModeController({
      scene, generator: record.runtime, renderer,
      matrix: record.matrix, visibility: record.visibility,
      building: record.building, environment
    });
  }

  _detachEffects(record) {
    if (record.particles) record.particles.dispose();
    if (record.modeController) record.modeController.dispose();
    if (record.matrix) record.matrix.dispose();
    record.particles = null;
    record.modeController = null;
    record.matrix = null;
    record.visibility = null;
    record.disposed = true;
  }

  _syncDebugGlobals() {
    if (typeof window === 'undefined') return;
    const active = this.active();
    window.__burjWorld = this;
    window.__burjBuildings = this.buildings;
    window.__burjParticles = active?.particles || null;
    window.__burjModes = active?.modeController || null;
  }

  /* ---------------------------------------------------------------- */
  /* Bounds / 统计 / 场景同步                                          */
  /* ---------------------------------------------------------------- */
  getWorldBounds() {
    const list = Array.from(this.buildings.values(), (r) => r.worldBounds).filter(Boolean);
    return aggregateBounds(list);
  }

  _descriptors() {
    return Array.from(this.buildings.values(), (r) => r.building);
  }

  _computeShadowConfig() {
    const agg = this.getWorldBounds();
    const maxHeight = Math.max(0, ...Array.from(this.buildings.values(), (r) => r.height));
    const elev = THREE.MathUtils.degToRad(CONFIG.environment.sunElevationDeg);
    const extent = Math.max(260, maxHeight * Math.cos(elev) * 0.5 + 140);
    const center = agg
      ? [0, 1, 2].map((i) => (agg.min[i] + agg.max[i]) / 2)
      : [0, maxHeight / 2, 0];
    return { center, extent, maxExtent: 4000 };
  }

  /** 建筑增删/移动后调用：AppShell 消费 Bounds 与相机约束，不重置用户相机。 */
  _syncWorld() {
    if (!this.app) return;
    this.app.buildingInstances = this._descriptors();
    this.app._updateBounds();
    this.app.setShadowBounds(this._computeShadowConfig());
    // 单 Burj 保留 Stage 6C 精确 clearance；多建筑用世界 AABB 障碍。
    this.app.options.clearanceGenerator = this.buildings.size === 1
      ? this.buildings.values().next().value.runtime
      : null;
    this.app.refreshCameraClearance();
    this._syncDebugGlobals();
  }

  getStats() {
    const perBuilding = Array.from(this.buildings.values(), (r) => ({
      instanceId: r.instanceId,
      typeId: r.typeId,
      mode: r.modeController?.mode ?? MODE.DAY,
      showState: r.particles?.state ?? 'INTACT',
      progress: r.particles?.progress ?? 0,
      triangles: r.stats?.triangles ?? 0,
      vertices: r.stats?.vertices ?? 0
    }));
    return {
      buildings: this.buildings.size,
      aggregate: {
        triangles: perBuilding.reduce((s, b) => s + b.triangles, 0),
        vertices: perBuilding.reduce((s, b) => s + b.vertices, 0),
        instances: this.buildings.size
      },
      worldBounds: this.getWorldBounds(),
      perBuilding
    };
  }

  /* ---------------------------------------------------------------- */
  /* 每栋建筑的公共操作                                                */
  /* ---------------------------------------------------------------- */
  setBuildingPlacement(instanceId, placement) {
    const record = this.buildings.get(instanceId);
    if (!record) return false;
    const next = normalizePlacement(placement);
    record.placement = next;
    record.building.placement = next;
    record.baseY = next.position[1];
    record.building.baseY = next.position[1];
    record.worldBounds = transformBuildingBounds(record.localBounds, next);
    record.root.position.fromArray(next.position);
    record.root.rotation.y = next.rotationY;
    record.root.updateMatrixWorld(true);
    this._syncWorld();
    return true;
  }

  setBuildingMode(instanceId, mode) {
    const record = this.buildings.get(instanceId);
    if (!record?.modeController || record.particles?.state !== 'INTACT') return false;
    const ok = record.modeController.setMode(mode) === true;
    // 局部模式不自动写全局环境；World Environment Mode 只能通过显式 API 改变。
    return ok;
  }

  toggleShow(instanceId) {
    const record = this.buildings.get(instanceId);
    return record?.particles?.toggle() === true;
  }

  reassembleBuilding(instanceId) {
    const record = this.buildings.get(instanceId);
    return record?.particles?.reassemble() === true;
  }

  cancelBuilding(instanceId) {
    const record = this.buildings.get(instanceId);
    return record?.particles?.cancel() === true;
  }

  setBuildingDebugView(instanceId, mode) {
    const record = this.buildings.get(instanceId);
    if (!record?.particles || !DEBUG_VIEWS.includes(mode)) return false;
    record.particles.setDebugView(mode);
    return true;
  }

  setBuildingCategoryFilter(instanceId, value) {
    const record = this.buildings.get(instanceId);
    if (!record?.particles) return false;
    record.particles.setCategoryFilter(value);
    return true;
  }

  setBuildingColorByCategory(instanceId, value) {
    const record = this.buildings.get(instanceId);
    if (!record?.particles) return false;
    record.particles.setColorByCategory(!!value);
    return true;
  }

  setWorldEnvironmentMode(mode) {
    if (!this.environment?.presets?.[mode]) return false;
    this.environment.requestMode(mode);
    const from = this.environment.snapshot();
    this.environment.apply(from, this.environment.presets[mode], 1);
    return true;
  }

  get worldEnvironmentMode() { return this.environment?.mode ?? MODE.DAY; }

  /** 兼容 Stage 6C 单建筑入口：键盘与 HUD 使用当前 active 建筑。 */
  setMode(mode) {
    const ok = this.setBuildingMode(this.activeId, mode);
    if (ok && this.worldEnvironmentSync) this.environment?.requestMode(mode);
    return ok;
  }

  get mode() { return this.active()?.modeController?.mode ?? MODE.DAY; }

  refocus() { return this.app?.refocus?.() === true; }

  /* ---------------------------------------------------------------- */
  /* 循环 / 输入 / HUD                                                 */
  /* ---------------------------------------------------------------- */
  _update(app, dt) {
    if (this.disposed) return;
    for (const record of Array.from(this.buildings.values())) {
      if (record.disposed) continue;
      record.modeController?.update(dt);
      record.matrix?.update(dt);
      if (record.particles && !record.particlesStarted) {
        record.particlesStarted = true;
        record.particles.prepare();
      }
      record.particles?.update(dt);
      if (record.modeController && record.particles) {
        record.modeController.setShowLock(record.particles.state !== 'INTACT');
        record.modeController.setShowProgress(record.particles.progress);
      }
    }
  }

  _keyDown(app, e) {
    const id = this.activeId;
    if (!id) return;
    const k = e.key.toLowerCase();
    const modeKey = modeFromKeyEvent(e);
    if (modeKey && this.getBuilding(id)?.particles?.state === 'INTACT') this.setMode(modeKey);
    if (k === 'm' && this.getBuilding(id)?.particles?.state === 'INTACT') {
      this.setMode(this.mode === MODE.MATRIX ? MODE.DAY : MODE.MATRIX);
    }
    if (k === 'p') this.toggleShow(id);
    if (k === 'r') this.reassembleBuilding(id);
    if (k === 'c') this.cancelBuilding(id);
    if (k === 'v') {
      const i = DEBUG_VIEWS.indexOf(this.debugView);
      this.debugView = DEBUG_VIEWS[(i + 1) % DEBUG_VIEWS.length];
      this.setBuildingDebugView(id, this.debugView);
    }
    const filter = categoryFilterFromKeyEvent(e);
    if (filter.active) this.setBuildingCategoryFilter(id, filter.value);
    if (k === 'x') {
      this.colorByCategory = !this.colorByCategory;
      this.setBuildingColorByCategory(id, this.colorByCategory);
    }
  }

  _hudStage(app) {
    if (!app.hud.particles) return;
    const active = this.active();
    if (!active?.particles) {
      setText(app.hud.particles, this.buildings.size ? '—' : 'EMPTY WORLD');
      return;
    }
    const s = active.particles.getStats();
    let text = '—';
    if (s.ready) {
      text = `${formatInt(s.total)} · ${s.state} · ${Math.round(s.progress * 100)}% · ${s.sampleMs}ms · DC ${app.renderer.info.render.calls}`;
    } else if (s.preparing) {
      text = 'PREPARING…';
    }
    if (this.buildings.size > 1) text += ` · ${this.buildings.size} BLDG`;
    setText(app.hud.particles, text);
  }

  /* ---------------------------------------------------------------- */
  /* 生命周期                                                          */
  /* ---------------------------------------------------------------- */
  _disposeAll() {
    if (this.disposed) return;
    this.disposed = true;
    for (const record of Array.from(this.buildings.values())) {
      this._detachEffects(record);
      if (record.root.parent) record.root.parent.remove(record.root);
      if (!record.instance.disposed) record.instance.dispose();
      this.generators.delete(record.instanceId);
    }
    this.buildings.clear();
    this.activeId = null;
    this.environment = null;
    this.shadowController = null;
    if (typeof window !== 'undefined') {
      window.__burjParticles = null;
      window.__burjModes = null;
      window.__burjBuildings = null;
      window.__burjWorld = null;
    }
  }

  dispose() {
    if (this.app) this.app.dispose();
    else this._disposeAll();
  }
}

export function createWorldShell(options) {
  return new WorldShell(options);
}
