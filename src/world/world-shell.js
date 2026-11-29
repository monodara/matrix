/**
 * src/world/world-shell.js
 * Stage 6C：单建筑 WorldShell（正式通用世界引擎入口）。
 *
 * 调用链：
 *   WorldShell → Building Registry → Burj Adapter → Frozen Burj Generator
 *   → Generic Building Runtime → Generic ModeController / Matrix / Dissolve / Particle
 *
 * AppShell 提供唯一 Renderer / Scene / Camera / 主循环；WorldShell 负责实例装配、
 * Bounds 汇总、全局环境与阴影所有权、更新顺序、失败回滚与统一生命周期。
 * 本阶段只装配单栋真实建筑，不实现多建筑调度 / LOD / 建筑选择。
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
import { transformBuildingBounds } from './bounds.js';
import { createBuildingRuntime } from './building-runtime.js';
import { createBurjVisualProvider } from './burj-visual-provider.js';

const DEBUG_VIEWS = ['building', 'particles', 'both', 'scattered'];
const MODE_LABEL = Object.freeze({
  [MODE.DAY]: 'WORLD · DAY',
  [MODE.NIGHT]: 'WORLD · NIGHT',
  [MODE.GEOMETRY]: 'WORLD · GEOMETRY',
  [MODE.MATRIX]: 'WORLD · MATRIX'
});

export class WorldShell {
  constructor(options = {}) {
    this.options = options || {};
    this.typeId = this.options.typeId || 'burj-khalifa';
    this.instanceId = this.options.instanceId || 'burj-main';
    this.placement = normalizePlacement(this.options.placement || { position: [0, 0, 0], rotationY: 0 });
    this.seed = Number.isFinite(this.options.seed) ? this.options.seed : CONFIG.seed;
    this.radialSegments = this.options.radialSegments || CONFIG.geometry.radialSegments;
    this.quality = this.options.quality || 'mid';

    this.registry = createBuildingRegistry();
    this.generators = new Map();
    this.app = null;
    this.instance = null;
    this.adapter = null;
    this.runtime = null;
    this.root = null;
    this.building = null;
    this.worldBounds = null;
    this.environment = null;
    this.shadowController = null;
    this.visibility = null;
    this.matrix = null;
    this.particles = null;
    this.modeController = null;
    this.particlesStarted = false;
    this.debugView = 'both';
    this.colorByCategory = false;
    this.disposed = false;
  }

  /** 构造 AppShell（不调用 init）；由 boot() 负责 init 与错误兜底。 */
  createApp(container) {
    this._registerTypes();
    this.instance = this.registry.create(this.typeId, {
      instanceId: this.instanceId,
      placement: this.placement,
      seed: this.seed,
      radialSegments: this.radialSegments
    });
    this.adapter = this.instance.adapter;
    const generator = this.generators.get(this.instanceId);
    if (!generator) throw new Error('Burj Generator 未由 Registry 工厂创建');

    const built = this.adapter.generate();
    if (!built) throw new Error('Burj Generator.generate() 未返回建筑 root');
    this.runtime = createBuildingRuntime(this.adapter, this.instanceId);
    // 必须先取 Building Local Bounds：一旦 built 挂到已摆放的 root 下，
    // getBounds() 会按其 matrixWorld 反算，把摆放旋转带进所谓“局部”坐标。
    const localBounds = this.adapter.getBounds({ precise: true });
    this.worldBounds = transformBuildingBounds(localBounds, this.placement);

    this.root = new THREE.Group();
    this.root.name = 'building-root';
    this.root.add(built);
    this.root.position.fromArray(this.placement.position);
    this.root.rotation.y = this.placement.rotationY;
    this.root.updateMatrixWorld(true);
    const stats = this.adapter.getStats() || {};
    const height = this.adapter.getHeight();

    this.building = {
      root: this.root,
      adapter: this.adapter,
      instanceId: this.instanceId,
      placement: this.placement,
      surfaces: this.adapter.getSurfaces(),
      bounds: localBounds,
      height,
      baseY: this.placement.position[1],
      visualProvider: createBurjVisualProvider(generator),
      getFacadeVisible: () => {
        const meshes = this.runtime.getFacadeMeshes?.() || null;
        const first = meshes && (meshes.glass || meshes[Object.keys(meshes)[0]]);
        return first?.parent?.visible ?? true;
      },
      setFacadeVisible: (value) => { this.runtime.setFacadeVisible?.(value); }
    };

    const settings = {
      render: { ...CONFIG.render },
      environment: { ...CONFIG.environment },
      camera: { ...CONFIG.camera }, // Legacy 默认视角；autoFit 留给未来多建筑入口
      site: { ...CONFIG.site },
      geometry: { ...CONFIG.geometry }
    };
    const elev = THREE.MathUtils.degToRad(CONFIG.environment.sunElevationDeg);
    const center = this.worldBounds
      ? [0, 1, 2].map((i) => (this.worldBounds.min[i] + this.worldBounds.max[i]) / 2)
      : [this.placement.position[0], height / 2 + this.placement.position[1], this.placement.position[2]];
    settings.shadow = {
      center,
      extent: Math.max(260, height * Math.cos(elev) * 0.5 + 140),
      maxExtent: 4000
    };

    this.app = new AppShell(container, {
      setup: (app) => this._setup(app),
      update: (app, dt) => this._update(app, dt),
      keyDown: (app, e) => this._keyDown(app, e),
      hudMode: () => MODE_LABEL[this.modeController?.mode] || MODE_LABEL[MODE.DAY],
      hudStage: (app) => this._hudStage(app),
      resize: () => {},
      dispose: () => this._disposeEffects()
    }, {
      generic: true,
      buildings: [this.building],
      settings,
      clearanceGenerator: this.runtime, // 保持 Legacy Burj 的相机防穿模精度
      statsProvider: () => ({
        height: this.adapter.getHeight(),
        setbacks: stats.setbacks ?? 0,
        modelTris: stats.triangles ?? 0
      })
    });
    return this.app;
  }

  _registerTypes() {
    this.registry.register({
      typeId: this.typeId,
      displayName: BUILDING_GENERATORS[this.typeId]?.displayName || this.typeId,
      ownsInstances: true,
      factory: ({ instanceId, placement, seed, radialSegments }) => {
        const Generator = BUILDING_GENERATORS[this.typeId];
        if (!Generator) throw new Error(`未注册的生成器类型：${this.typeId}`);
        const generator = new Generator({ seed, radialSegments });
        this.generators.set(instanceId, generator);
        return wrapLegacyGenerator(generator, {
          typeId: this.typeId,
          displayName: Generator.displayName,
          owned: true
        });
      }
    });
  }

  _setup(app) {
    if (this.disposed) return;
    const scene = app.scene;
    const sun = scene.getObjectByName('sun');
    const sky = scene.getObjectByName('sky');

    // 全局环境由 WorldShell 持有的适配器独占；建筑控制器只经 environment 接口委托。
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

    // 全局阴影引用计数：溶解期间关闭阴影，结束后回到“世界环境模式”的目标值。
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
      }
    };

    this.visibility = createVisibilityController({ group: this.root });
    this.matrix = createMatrixEffect({
      scene, generator: this.runtime, building: this.building,
      options: { seed: this.seed }
    });
    this.particles = createParticleSystem({
      scene, generator: this.runtime, building: this.building,
      renderer: app.renderer, matrix: this.matrix, visibility: this.visibility,
      options: { quality: this.quality, seed: this.seed, shadowController: this.shadowController }
    });
    this.modeController = createModeController({
      scene, generator: this.runtime, renderer: app.renderer,
      matrix: this.matrix, visibility: this.visibility,
      building: this.building, environment: this.environment
    });

    window.__burjWorld = this;
    window.__burjParticles = this.particles;
    window.__burjModes = this.modeController;
  }

  _update(app, dt) {
    if (this.disposed) return;
    if (this.modeController) this.modeController.update(dt);
    if (this.matrix) this.matrix.update(dt);
    if (this.particles && !this.particlesStarted) {
      this.particlesStarted = true;
      this.particles.prepare();
    }
    if (this.particles) this.particles.update(dt);
    if (this.modeController && this.particles) {
      this.modeController.setShowLock(this.particles.state !== 'INTACT');
      this.modeController.setShowProgress(this.particles.progress);
    }
  }

  _keyDown(app, e) {
    const k = e.key.toLowerCase();
    const modeKey = modeFromKeyEvent(e);
    if (modeKey && this.particles?.state === 'INTACT') this.setMode(modeKey);
    if (k === 'm' && this.particles?.state === 'INTACT') {
      this.setMode(this.modeController?.mode === MODE.MATRIX ? MODE.DAY : MODE.MATRIX);
    }
    if (k === 'p') this.particles?.toggle();
    if (k === 'r') this.particles?.reassemble();
    if (k === 'c') this.particles?.cancel();
    if (k === 'v') {
      const i = DEBUG_VIEWS.indexOf(this.debugView);
      this.debugView = DEBUG_VIEWS[(i + 1) % DEBUG_VIEWS.length];
      this.particles?.setDebugView(this.debugView);
    }
    const filter = categoryFilterFromKeyEvent(e);
    if (filter.active) this.particles?.setCategoryFilter(filter.value);
    if (k === 'x') {
      this.colorByCategory = !this.colorByCategory;
      this.particles?.setColorByCategory(this.colorByCategory);
    }
  }

  _hudStage(app) {
    if (!app.hud.particles || !this.particles) return;
    const s = this.particles.getStats();
    let text = '—';
    if (s.ready) {
      text = `${formatInt(s.total)} · ${s.state} · ${Math.round(s.progress * 100)}% · ${s.sampleMs}ms · DC ${app.renderer.info.render.calls}`;
    } else if (s.preparing) {
      text = 'PREPARING…';
    }
    setText(app.hud.particles, text);
  }

  /** 模式命令：World Environment Mode 与 Building Mode 分别记录，未来可独立控制。 */
  setMode(mode) {
    const ok = this.modeController?.setMode(mode) === true;
    if (ok) this.environment?.requestMode(mode);
    return ok;
  }

  get mode() { return this.modeController?.mode ?? MODE.DAY; }
  get worldEnvironmentMode() { return this.environment?.mode ?? MODE.DAY; }

  /** 逆序释放；只释放 WorldShell 拥有的资源，AppShell 继续管理 renderer / 场地 / 环境贴图。 */
  _disposeEffects() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.particles) this.particles.dispose();
    if (this.modeController) this.modeController.dispose();
    if (this.matrix) this.matrix.dispose();
    this.particles = null;
    this.modeController = null;
    this.matrix = null;
    this.visibility = null;
    this.environment = null;
    this.shadowController = null;
    if (this.instance && !this.instance.disposed) this.instance.dispose();
    if (window.__burjParticles) window.__burjParticles = null;
    if (window.__burjModes) window.__burjModes = null;
    if (window.__burjWorld) window.__burjWorld = null;
  }

  dispose() {
    if (this.app) this.app.dispose();
    else this._disposeEffects();
  }
}

export function createWorldShell(options) {
  return new WorldShell(options);
}
