/**
 * src/app-shell.js
 * 共享应用壳：渲染器、场景/天空/环境、光照、场地、建筑、相机约束、
 * OrbitControls、HUD、动画循环与资源释放。
 *
 * Stage 3 / 4 / 5 入口只提供各自的状态与覆盖层（通过 hooks 注入），
 * 不再复制整套壳层代码。Stage 1 / 2 的历史入口保持原样，不在此重构范围内。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { CONFIG, createRng } from './config.js';
import { BUILDING_GENERATORS } from './burj-generator-stage2-final.js';
import { resolveAppSettings } from './world/app-settings.js';
import {
  normalizeBounds, transformBuildingBounds, aggregateBounds,
  boundsCenter, boundsSize, cameraFraming, particleAnimationBounds
} from './world/bounds.js';

export function fatal(title, msg, detail) {
  if (typeof window.__burjShowError === 'function') {
    window.__burjShowError(title, msg, detail || '');
  } else {
    console.error(title, msg, detail);
  }
}

export function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

export function formatInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** 等待浏览器至少完成一次绘制（保证加载提示在同步生成几何前可见） */
export function nextPaint() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => setTimeout(finish, 0));
    // 后台标签页或被节流的渲染循环中 rAF 可能长时间不触发，兜底继续初始化
    setTimeout(finish, 300);
  });
}

/**
 * 阶段专属 hook（均为可选）：
 *   setup(app)          建筑生成后创建覆盖层/控制器（Matrix、粒子、模式）
 *   update(app, dt)     每帧更新（在渲染之前，顺序与历史实现一致）
 *   keyDown(app, e)     键盘处理；壳层已过滤 repeat / 修饰键
 *   hudMode(app)        返回 MODE 文本
 *   hudStage(app)       更新阶段专属 HUD 字段
 *   resize(app)         resize 时的阶段专属处理
 *   dispose(app)        释放阶段专属资源（在 renderer/建筑释放之前）
 */
export class AppShell {
  constructor(container, hooks = {}, options = {}) {
    this.container = container;
    this.hooks = hooks;
    this.options = options || {};
    this.settings = resolveAppSettings(this.options, CONFIG);
    this.generic = this.options.generic === true || Array.isArray(this.options.buildings);
    this.buildingInstances = Array.isArray(this.options.buildings) ? this.options.buildings : [];
    this.bounds = {
      buildingLocal: [], buildingWorld: [], sceneAggregate: null,
      site: null, particleAnimation: null
    };
    this.updaters = [];
    this.paused = false;
    this.hidden = typeof document !== 'undefined' && !!document.hidden;
    this.statsProvider = this.options.statsProvider || null;
    this.externalResources = new Set(this.options.externalResources || []);
    this.clock = new THREE.Clock();
    this.disposables = [];
    this.fps = { frames: 0, time: 0, value: 0 };
    this.hudTimer = 0;
    this.firstFrameDone = false;
    this.disposed = false;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.sunDirection = new THREE.Vector3();
    this.sunLight = null;
    this.envRenderTarget = null;
    this.generator = null;
    this.building = null;
    this.buildingStats = null;

    this.loader = document.getElementById('loader');
    this.hud = {
      mode: document.getElementById('hud-mode'),
      height: document.getElementById('hud-height'),
      setbacks: document.getElementById('hud-setbacks'),
      modelTris: document.getElementById('hud-model-tris'),
      tris: document.getElementById('hud-tris'),
      fps: document.getElementById('hud-fps'),
      cam: document.getElementById('hud-cam'),
      particles: document.getElementById('hud-particles')
    };
    for (const [key, el] of Object.entries(this.hud)) {
      // particles 是 Stage 4/5 专属字段，Stage 3 页面没有该元素，属正常情况
      if (!el && key !== 'particles') console.warn(`[App] 未找到 HUD 元素：${key}`);
    }

    this._onResize = this._onResize.bind(this);
    this._onVisibilityChange = () => { this.hidden = !!document.hidden; };
    this._onContextMenu = (e) => e.preventDefault();
    this._onKeyDown = (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      this.hooks.keyDown?.(this, e);
    };
    this._onPageHide = (e) => {
      // bfcache 缓存页面时保留状态，真正卸载时才释放
      if (e && e.persisted) return;
      this.dispose();
    };
    this._onContextLost = (e) => {
      e.preventDefault();
      this.renderer && this.renderer.setAnimationLoop(null);
      fatal('WebGL 上下文丢失', '显卡驱动重置或资源不足导致渲染上下文丢失，请刷新页面。');
    };
  }

  init() {
    this._initRenderer();
    this._initScene();
    this._updateBounds();
    this._initCamera();
    this._initEnvironment();
    this._initLights();
    this._initSite();
    this._initBuilding();
    this._buildCameraClearance();
    this.hooks.setup?.(this);
    this._initControls();
    this._initEvents();
    this._initHudStatic();

    // 场景为静态：阴影贴图只在构建完成后更新一次
    this.renderer.shadowMap.needsUpdate = true;

    this.clock.start();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  /** 计算并分离四类 Bounds；不把局部中心简单加平移代替旋转后的世界 AABB */
  _updateBounds() {
    const local = this.buildingInstances.map((b) => normalizeBounds(b.bounds)).filter(Boolean);
    const world = this.buildingInstances.map((b, i) => transformBuildingBounds(b.bounds, b.placement || {})).filter(Boolean);
    const half = this.settings.site.groundSize / 2;
    this.bounds.buildingLocal = local;
    this.bounds.buildingWorld = world;
    this.bounds.site = { min: [-half, 0, -half], max: [half, 0, half] };
    this.bounds.sceneAggregate = aggregateBounds(world);
    const padding = (this.particles?.spread || 0) + (this.particles?.floatMax || 0);
    this.bounds.particleAnimation = this.bounds.sceneAggregate
      ? particleAnimationBounds(this.bounds.sceneAggregate, padding, 0)
      : null;
  }

  /** 用户主动重新聚焦；不每帧自动重置相机 */
  refocus() {
    if (!this.generic || !this.bounds.sceneAggregate) return false;
    const framing = cameraFraming(
      this.bounds.sceneAggregate,
      Math.max(0.1, this.camera?.aspect ?? (window.innerWidth / Math.max(1, window.innerHeight))),
      this.settings.camera.fov,
      this.settings.camera.framing || {}
    );
    if (!framing) return false;
    this.controls.target.fromArray(framing.target);
    this.camera.position.fromArray(framing.position);
    this.controls.update();
    return true;
  }

  addUpdater(fn) {
    if (typeof fn !== 'function' || this.updaters.includes(fn)) return false;
    this.updaters.push(fn);
    return true;
  }

  removeUpdater(fn) {
    const i = this.updaters.indexOf(fn);
    if (i < 0) return false;
    this.updaters.splice(i, 1);
    return true;
  }

  setPaused(value) { this.paused = !!value; }

  /* ---------------------------------------------------------------- */
  /* 渲染器                                                            */
  /* ---------------------------------------------------------------- */
  _initRenderer() {
    let renderer;
    const injected = this.options.renderer || null;
    if (injected) {
      // 外部注入的 Renderer：AppShell 只借用，不负责 dispose / forceContextLoss / 移除 canvas。
      renderer = injected;
      this.ownsRenderer = false;
    } else {
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: this.settings.render.antialias,
          powerPreference: 'high-performance'
        });
      } catch (err) {
        throw new Error('无法创建 WebGLRenderer：' + (err && err.message ? err.message : err));
      }
      this.ownsRenderer = true;
    }
    if (!renderer.capabilities.isWebGL2) {
      if (this.ownsRenderer) renderer.dispose();
      throw new Error('当前环境未提供 WebGL 2.0 上下文。');
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.render.maxPixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = this.settings.render.exposure;
    renderer.shadowMap.enabled = this.settings.render.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    if (this.ownsRenderer) this.container.appendChild(renderer.domElement);
    this.renderer = renderer;
  }

  /* ---------------------------------------------------------------- */
  /* 场景与太阳方向                                                    */
  /* ---------------------------------------------------------------- */
  _initScene() {
    const env = this.settings.environment;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(env.fogColor, env.fogDensity);
    const phi = THREE.MathUtils.degToRad(90 - env.sunElevationDeg);
    const theta = THREE.MathUtils.degToRad(env.sunAzimuthDeg);
    this.sunDirection.setFromSphericalCoords(1, phi, theta).normalize();
  }

  /* ---------------------------------------------------------------- */
  /* 摄像机                                                            */
  /* ---------------------------------------------------------------- */
  _initCamera() {
    const c = this.settings.camera;
    const camera = new THREE.PerspectiveCamera(c.fov, window.innerWidth / window.innerHeight, c.near, c.far);
    let pos = c.position, target = c.target;
    if (this.generic && c.autoFit && this.bounds.sceneAggregate) {
      const framing = cameraFraming(
        this.bounds.sceneAggregate,
        Math.max(0.1, window.innerWidth / Math.max(1, window.innerHeight)),
        c.fov,
        c.framing || {}
      );
      if (framing) { pos = framing.position; target = framing.target; }
    }
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(target[0], target[1], target[2]);
    this._initialCamera = { position: pos.slice(), target: target.slice() };
    this.camera = camera;
  }

  /* ---------------------------------------------------------------- */
  /* 天空 + PMREM 环境反射                                             */
  /* ---------------------------------------------------------------- */
  _applySkyUniforms(sky) {
    const env = this.settings.environment;
    const u = sky.material.uniforms;
    u.turbidity.value = env.turbidity;
    u.rayleigh.value = env.rayleigh;
    u.mieCoefficient.value = env.mieCoefficient;
    u.mieDirectionalG.value = env.mieDirectionalG;
    u.sunPosition.value.copy(this.sunDirection);
  }

  _initEnvironment() {
    const env = this.settings.environment;

    // 可见天空（缩放至相机远裁剪面以内：盒子角点距离 ≈ 0.866 × scale）
    const sky = new Sky();
    sky.name = 'sky';
    sky.scale.setScalar(Math.min(25000, this.settings.camera.far * 0.8));
    this._applySkyUniforms(sky);
    this.scene.add(sky);
    this.disposables.push(sky.geometry, sky.material);

    // 环境反射：独立场景中的天空 + 地平线以下的地面辐射半球
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(50); // PMREM 立方相机 far = 100
    this._applySkyUniforms(envSky);
    envSky.renderOrder = 0;
    envScene.add(envSky);

    const gc = env.envGroundColor;
    const gi = env.envGroundIntensity;
    const groundColor = new THREE.Color().setRGB(gc[0] * gi, gc[1] * gi, gc[2] * gi, THREE.LinearSRGBColorSpace);
    const domeGeo = new THREE.SphereGeometry(20, 64, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    const domeMat = new THREE.MeshBasicMaterial({ color: groundColor, side: THREE.BackSide, fog: false });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.renderOrder = 1;
    envScene.add(dome);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = pmrem.fromScene(envScene, 0.02, 0.1, 100);
    this.scene.environment = this.envRenderTarget.texture;
    pmrem.dispose();

    envSky.geometry.dispose();
    envSky.material.dispose();
    domeGeo.dispose();
    domeMat.dispose();
  }

  /* ---------------------------------------------------------------- */
  /* 灯光与阴影                                                        */
  /* ---------------------------------------------------------------- */
  _initLights() {
    const env = this.settings.environment;

    const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiIntensity);
    hemi.name = 'hemi';
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity);
    sun.name = 'sun';
    sun.castShadow = this.settings.render.shadows;
    const size = this.settings.render.shadowMapSize;
    sun.shadow.mapSize.set(size, size);
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.4;

    this.scene.add(sun, sun.target);
    this.sunLight = sun;
    this._applyShadowBounds(this.settings.shadow);
  }

  /** 阴影范围应用：初始化与建筑集合变化共用同一实现，Extent 始终有上限。 */
  _applyShadowBounds(cfg = null) {
    const sun = this.sunLight;
    if (!sun) return;
    const env = this.settings.environment;
    const elev = THREE.MathUtils.degToRad(env.sunElevationDeg);
    let focus = new THREE.Vector3(0, 414, 0);
    let extent = Math.max(260, 828 * Math.cos(elev) * 0.5 + 140);
    if (this.generic) {
      const config = cfg || {};
      const agg = this.bounds.sceneAggregate;
      if (Array.isArray(config.center) && config.center.length === 3) {
        focus = new THREE.Vector3().fromArray(config.center);
      } else if (agg) {
        focus = new THREE.Vector3().fromArray(boundsCenter(agg));
      }
      if (Number.isFinite(config.extent) && config.extent > 0) {
        extent = config.extent;
      } else if (agg) {
        const sz = boundsSize(agg);
        extent = Math.max(260, Math.max(sz[0], sz[1], sz[2]) * 0.6 + 140);
      }
      const maxExtent = Number.isFinite(config.maxExtent) ? config.maxExtent : 4000;
      extent = Math.min(maxExtent, extent);
    }
    const distance = 1600;
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(this.sunDirection, distance);
    const cam = sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 10;
    cam.far = distance + focus.y / Math.max(0.1, Math.sin(elev)) + 400;
    cam.updateProjectionMatrix();
    if (this.renderer && this.renderer.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    this._shadowExtent = extent;
  }

  /** WorldShell 在建筑增删/移动后调用；不重建 Renderer 或主循环。 */
  setShadowBounds(config) {
    this.settings.shadow = config || null;
    this._applyShadowBounds(this.settings.shadow);
  }

  /** WorldShell 在建筑增删后调用；单建筑保留精确 clearance，多建筑用世界 AABB 障碍。 */
  refreshCameraClearance() {
    this._buildCameraClearance();
  }

  /* ---------------------------------------------------------------- */
  /* 场地：沙地、广场、环路、示意湖泊                                   */
  /* ---------------------------------------------------------------- */
  _createSandTexture(rng) {
    const S = 256;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#c8b291';
    ctx.fillRect(0, 0, S, S);

    // 低频斑块
    for (let i = 0; i < 60; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 12 + rng() * 40;
      const light = rng() > 0.5;
      const a = 0.04 + rng() * 0.06;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, light ? `rgba(236,220,190,${a})` : `rgba(150,124,92,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      // 平铺：在四周复制以保证无缝
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          ctx.save();
          ctx.translate(ox, oy);
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
          ctx.restore();
        }
      }
    }

    // 高频颗粒噪声
    const img = ctx.getImageData(0, 0, S, S);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rng() - 0.5) * 22;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n * 0.92));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n * 0.8));
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }

  _createLakeShape(rng, radius) {
    const shape = new THREE.Shape();
    const segments = 128;
    const ph1 = rng() * Math.PI * 2;
    const ph2 = rng() * Math.PI * 2;
    const ph3 = rng() * Math.PI * 2;
    const a1 = 0.1 + rng() * 0.06;
    const a2 = 0.05 + rng() * 0.04;
    const a3 = 0.02 + rng() * 0.02;
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      const r =
        radius *
        (1 + a1 * Math.sin(2 * t + ph1) + a2 * Math.sin(3 * t + ph2) + a3 * Math.sin(7 * t + ph3)) *
        (1 - a1 * 0.5);
      const x = Math.cos(t) * r * 1.25;
      const y = Math.sin(t) * r * 0.82;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    return shape;
  }

  _initSite() {
    const site = this.settings.site;
    const rng = createRng(this.settings.seed ^ 0x5a17e);
    const group = new THREE.Group();
    group.name = 'site';

    // 沙地
    const sandTex = this._createSandTexture(rng);
    sandTex.repeat.set(site.groundSize / 40, site.groundSize / 40);
    const groundGeo = new THREE.CircleGeometry(site.groundSize / 2, 128);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      name: 'ground-sand',
      color: 0xffffff,
      map: sandTex,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.6
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.name = 'ground';
    ground.receiveShadow = true;
    group.add(ground);

    // 广场铺装
    const plazaGeo = new THREE.CircleGeometry(site.plazaRadius, 160);
    plazaGeo.rotateX(-Math.PI / 2);
    const plazaMat = new THREE.MeshStandardMaterial({
      name: 'plaza-paving',
      color: 0xd9d1c3,
      roughness: 0.72,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2
    });
    const plaza = new THREE.Mesh(plazaGeo, plazaMat);
    plaza.name = 'plaza';
    plaza.position.y = 0.15;
    plaza.receiveShadow = true;
    group.add(plaza);

    // 环路
    const roadGeo = new THREE.RingGeometry(site.roadInner, site.roadOuter, 256, 1);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.MeshStandardMaterial({
      name: 'road-asphalt',
      color: 0x3a3c3f,
      roughness: 0.88,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.name = 'ring-road';
    road.position.y = 0.3;
    road.receiveShadow = true;
    group.add(road);

    // 示意湖泊（程序化形状，非真实测绘）
    const lake = site.lake;
    const lakeShape = this._createLakeShape(rng, lake.radius);
    const lakeGeo = new THREE.ShapeGeometry(lakeShape, 1);
    lakeGeo.rotateX(-Math.PI / 2);
    const lakeMat = new THREE.MeshStandardMaterial({
      name: 'lake-water',
      color: 0x1b3846,
      roughness: 0.06,
      metalness: 0.2,
      envMapIntensity: 1.3,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6
    });
    const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
    lakeMesh.name = 'lake';
    lakeMesh.position.set(lake.centerX, 0.45, lake.centerZ);
    lakeMesh.receiveShadow = true;
    group.add(lakeMesh);

    // 湖岸石材边沿
    const rimPts = lakeShape.getPoints(128);
    const rimShape = new THREE.Shape();
    const outer = rimPts.map((p) => p.clone().multiplyScalar(1.04));
    outer.forEach((p, i) => (i === 0 ? rimShape.moveTo(p.x, p.y) : rimShape.lineTo(p.x, p.y)));
    rimShape.closePath();
    const hole = new THREE.Path();
    rimPts.forEach((p, i) => (i === 0 ? hole.moveTo(p.x, p.y) : hole.lineTo(p.x, p.y)));
    hole.closePath();
    rimShape.holes.push(hole);
    const rimGeo = new THREE.ShapeGeometry(rimShape, 1);
    rimGeo.rotateX(-Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({
      name: 'lake-rim',
      color: 0xcbbfae,
      roughness: 0.8,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6
    });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.name = 'lake-rim';
    rim.position.set(lake.centerX, 0.45, lake.centerZ);
    rim.receiveShadow = true;
    group.add(rim);

    this.scene.add(group);
    this.disposables.push(
      sandTex,
      groundGeo, groundMat,
      plazaGeo, plazaMat,
      roadGeo, roadMat,
      lakeGeo, lakeMat,
      rimGeo, rimMat
    );
  }

  /* ---------------------------------------------------------------- */
  /* 建筑                                                              */
  /* ---------------------------------------------------------------- */
  _initBuilding() {
    if (this.generic) {
      const t0 = performance.now();
      for (const instance of this.buildingInstances) {
        const root = instance.root || instance.group;
        if (root && !root.parent) this.scene.add(root);
      }
      const stats = this.buildingInstances.map(i => i.stats || i.adapter?.getStats?.() || {});
      this.buildingStats = {
        triangles: stats.reduce((s, v) => s + (v.triangles || 0), 0),
        vertices: stats.reduce((s, v) => s + (v.vertices || 0), 0),
        instances: stats.reduce((s, v) => s + (v.instances || 0), 0)
      };
      console.info(`[AppShell] generic buildings: ${this.buildingInstances.length}, ${formatInt(this.buildingStats.triangles)} triangles, ${(performance.now() - t0).toFixed(1)} ms`);
      return;
    }
    const Generator = BUILDING_GENERATORS[this.settings.building];
    if (!Generator) {
      throw new Error(
        `未注册的建筑生成器：${this.settings.building}（可用：${Object.keys(BUILDING_GENERATORS).join(', ')}）`
      );
    }
    const t0 = performance.now();
    this.generator = new Generator({
      seed: this.settings.seed,
      radialSegments: this.settings.geometry.radialSegments
    });
    this.building = this.generator.generate();
    this.scene.add(this.building);
    this.buildingStats = this.generator.getStats();
    const dt = performance.now() - t0;
    console.info(
      `[App] ${Generator.displayName || Generator.id} 生成完成：` +
        `${formatInt(this.buildingStats.triangles)} 三角形，` +
        `${formatInt(this.buildingStats.vertices)} 顶点，用时 ${dt.toFixed(1)} ms`
    );
  }

  /* ---------------------------------------------------------------- */
  /* OrbitControls                                                     */
  /* ---------------------------------------------------------------- */
  _initControls() {
    const c = this.settings.camera;
    const controls = new OrbitControls(this.camera, this.renderer.domElement);
    // 自动适配时必须使用 _initCamera 解析出的 target；否则 Legacy 的 [0,330,0]
    // 会覆盖 Bounds 中心，且随后 _constrainCamera 会把它钳到建筑高度上限。
    const resolvedTarget = this._initialCamera?.target || c.target;
    controls.target.set(resolvedTarget[0], resolvedTarget[1], resolvedTarget[2]);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = c.minDistance;
    controls.maxDistance = c.maxDistance;
    controls.minPolarAngle = 0.02;
    controls.maxPolarAngle = Math.PI - 0.02;
    controls.screenSpacePanning = true;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.8;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls.update();
    this.controls = controls;
  }

  /**
   * 按建筑实际顶点构建“高度 → 水平安全半径”查找表，用于相机防穿模。
   * 只读取生成器提供的几何；不修改、不释放任何建筑资源。
   * 相邻高度桶取最大值做保守扩展，避免退台边缘出现漏判。
   */
  _buildCameraClearance() {
    // 通用建筑默认用世界 AABB 障碍；WorldShell 可注入由 Adapter 公共接口
    // 派生出的精确 clearance 源，以保持 Legacy Burj 的相机防穿模行为。
    const clearanceSource = this.generator || this.options.clearanceGenerator || null;
    if (this.generic && !clearanceSource) {
      const obstacles = this.bounds.buildingWorld.map((b) => ({
        center: [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2],
        radius: Math.max(Math.abs(b.max[0] - b.min[0]), Math.abs(b.max[2] - b.min[2])) / 2,
        minY: b.min[1], maxY: b.max[1]
      })).filter(o => o.radius > 0 && Number.isFinite(o.radius));
      this._cameraClearance = obstacles.length ? { obstacles } : null;
      return;
    }
    const step = 3.6;
    const height = Number(clearanceSource?.data?.totalHeight ?? clearanceSource?.data?.measuredHeight ?? (this.bounds.sceneAggregate?.max[1] ?? 828));
    const bins = Math.max(1, Math.ceil((height + step) / step));
    const raw = new Float32Array(bins);
    const surfaces = clearanceSource?.getSurfaceGeometries?.() || [];

    for (const surface of surfaces) {
      const pos = surface?.geometry?.attributes?.position;
      if (!pos) continue;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < 0 || y > height) continue;
        const b = Math.min(bins - 1, Math.floor(y / step));
        const r = Math.hypot(pos.getX(i), pos.getZ(i));
        if (r > raw[b]) raw[b] = r;
      }
    }

    const radii = new Float32Array(bins);
    for (let i = 0; i < bins; i++) {
      radii[i] = Math.max(
        raw[i] || 0,
        i > 0 ? raw[i - 1] : 0,
        i < bins - 1 ? raw[i + 1] : 0
      );
    }
    this._cameraClearance = { step, bins, radii, height };
  }

  /** 相机低于建筑顶部时，若进入建筑包围圆柱则沿径向推出 */
  _pushCameraOutOfBuilding() {
    const clearance = this._cameraClearance;
    if (!clearance) return;
    const p = this.camera.position;
    if (clearance.obstacles) {
      for (const o of clearance.obstacles) {
        if (p.y < o.minY - 10 || p.y > o.maxY + 10) continue;
        const dx = p.x - o.center[0], dz = p.z - o.center[1];
        const d = Math.hypot(dx, dz);
        const safe = o.radius + 6;
        if (d >= safe) continue;
        if (d < 1e-4) { p.x = o.center[0] + safe; p.z = o.center[1]; }
        else { p.x = o.center[0] + dx / d * safe; p.z = o.center[1] + dz / d * safe; }
      }
      return;
    }
    if (p.y > clearance.height + 10) return; // 顶部上方可以自由俯视
    const bin = Math.min(clearance.bins - 1, Math.max(0, Math.floor(p.y / clearance.step)));
    const safeRadius = clearance.radii[bin] + 6; // 6 m 余量，大于相机近裁剪面
    const horiz = Math.hypot(p.x, p.z);
    if (horiz >= safeRadius) return;
    if (horiz < 1e-4) {
      p.x = safeRadius;
      p.z = 0;
    } else {
      const scale = safeRadius / horiz;
      p.x *= scale;
      p.z *= scale;
    }
  }

  /** 限制平移范围，避免目标点/相机进入地下或远离场地 */
  _constrainCamera() {
    const target = this.controls.target;
    const agg = this.bounds.sceneAggregate;
    const buildingHeight = this.generic
      ? (agg?.max[1] ?? this.settings.camera.defaultHeight ?? 100)
      : Number(this.generator?.data?.totalHeight ?? this.generator?.data?.measuredHeight ?? 828);
    const minY = this.generic ? Math.min(0, agg?.min[1] ?? 0) : 0;
    const maxY = buildingHeight + 50;
    target.y = THREE.MathUtils.clamp(target.y, minY, maxY);
    const horiz = Math.hypot(target.x, target.z);
    // 通用路径：平移后的建筑必须仍可作为观察目标，不能钳回原点附近。
    const maxR = this.generic && agg
      ? Math.max(
          this.settings.site.groundSize * 0.3,
          Math.max(Math.abs(agg.min[0]), Math.abs(agg.max[0]), Math.abs(agg.min[2]), Math.abs(agg.max[2])) + 50
        )
      : this.settings.site.groundSize * 0.3;
    if (horiz > maxR) {
      const s = maxR / horiz;
      target.x *= s;
      target.z *= s;
    }
    const minCameraY = this.generic
      ? (Number.isFinite(this.settings.camera.minY) ? this.settings.camera.minY : minY - 50)
      : 2;
    if (this.camera.position.y < minCameraY) this.camera.position.y = minCameraY;
    this._pushCameraOutOfBuilding();
  }

  /* ---------------------------------------------------------------- */
  /* 事件                                                              */
  /* ---------------------------------------------------------------- */
  _initEvents() {
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('keydown', this._onKeyDown);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('contextmenu', this._onContextMenu);
  }

  _onResize() {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.settings.render.maxPixelRatio));
    this.renderer.setSize(w, h);
    if (this.matrix && typeof this.matrix.resize === 'function') this.matrix.resize();
    this.hooks.resize?.(this);
  }

  /* ---------------------------------------------------------------- */
  /* HUD                                                               */
  /* ---------------------------------------------------------------- */
  _initHudStatic() {
    const s = this.buildingStats;
    setText(this.hud.mode, this.hooks.hudMode?.(this) ?? '');
    const provider = this.statsProvider ? (this.statsProvider(this) || {}) : {};
    if (s || provider.height !== undefined || this.generic) {
      const data = this.generator && this.generator.data;
      const height = Number(
        provider.height ??
        (this.generic ? (this.bounds.sceneAggregate?.max[1] ?? 0) : (data?.totalHeight ?? data?.measuredHeight ?? 828))
      );
      const setbacks = provider.setbacks ?? (this.generic ? 0 : (data?.setbacks?.length ?? 0));
      const triangles = provider.modelTris ?? s?.triangles ?? 0;

      setText(this.hud.height, `${height.toFixed(1)} m`);
      setText(this.hud.setbacks, `${setbacks}`);
      setText(this.hud.modelTris, formatInt(triangles));
    }
  }

  _updateHud() {
    const mode = this.hooks.hudMode?.(this);
    if (mode) setText(this.hud.mode, mode);
    setText(this.hud.fps, this.fps.value > 0 ? this.fps.value.toFixed(0) : '—');
    setText(this.hud.tris, formatInt(this.renderer.info.render.triangles));
    const p = this.camera.position;
    setText(this.hud.cam, `${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(0)}`);
    this.hooks.hudStage?.(this);
  }

  /* ---------------------------------------------------------------- */
  /* 动画循环                                                          */
  /* ---------------------------------------------------------------- */
  _frame() {
    if (this.disposed) return;
    const rawDelta = this.clock.getDelta();
    if (this.paused || this.hidden) return;
    const delta = Math.min(rawDelta, this.generic ? 0.05 : 1);

    this.controls.update();
    this._constrainCamera();
    this.hooks.update?.(this, delta);
    for (const fn of this.updaters) {
      try { fn(this, delta); } catch (err) { console.error('[AppShell] updater error', err); }
    }

    this.renderer.render(this.scene, this.camera);

    this.fps.frames++;
    this.fps.time += delta;
    if (this.fps.time >= 0.5) {
      this.fps.value = this.fps.frames / this.fps.time;
      this.fps.frames = 0;
      this.fps.time = 0;
    }

    this.hudTimer += delta;
    if (this.hudTimer >= 0.25 || !this.firstFrameDone) {
      this.hudTimer = 0;
      this._updateHud();
    }

    if (!this.firstFrameDone) {
      this.firstFrameDone = true;
      if (this.loader) this.loader.className = 'hidden';
    }
  }

  /* ---------------------------------------------------------------- */
  /* 释放                                                              */
  /* ---------------------------------------------------------------- */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onResize);
    window.removeEventListener('pagehide', this._onPageHide);
    window.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.updaters.length = 0;

    this.hooks.dispose?.(this);

    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
      this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLost, false);
      this.renderer.domElement.removeEventListener('contextmenu', this._onContextMenu);
    }
    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }
    if (this.generator) {
      this.generator.dispose();
      this.generator = null;
      this.building = null;
    }
    for (const d of this.disposables) {
      if (d && !this.externalResources.has(d) && typeof d.dispose === 'function') d.dispose();
    }
    this.disposables = [];
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    if (this.sunLight && this.sunLight.shadow && this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    if (this.scene) {
      this.scene.environment = null;
      this.scene.clear();
    }
    if (this.renderer) {
      if (this.ownsRenderer !== false) {
        // 拥有的 Renderer：显式释放 GPU 上下文，避免频繁创建/销毁时
        // 浏览器保留过多活跃 WebGL context。外部注入的 Renderer 不受影响。
        try { this.renderer.forceContextLoss?.(); } catch (err) { console.warn('[AppShell] forceContextLoss 失败', err); }
        this.renderer.dispose();
        if (this.renderer.domElement.parentNode) {
          this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
        }
      }
      this.renderer = null;
    }
  }
}

/**
 * 通用启动流程：WebGL2 预检、加载提示、超时兜底与 App 生命周期。
 * @param {(container: HTMLElement) => AppShell} createApp 构造阶段 App 的工厂
 */
export async function boot(createApp) {
  if (window.__burjNoWebGL2) {
    if (window.__burjBootTimer) clearTimeout(window.__burjBootTimer);
    return;
  }

  const container = document.getElementById('viewport');
  if (!container) {
    fatal('初始化失败', '页面中缺少 #viewport 容器元素。');
    return;
  }

  // 让加载提示先完成绘制，再执行同步几何生成
  await nextPaint();

  let app = null;
  try {
    app = createApp(container);
    app.init();
    window.__burjReady = true;
    if (window.__burjBootTimer) clearTimeout(window.__burjBootTimer);
    if (typeof window.__burjHideBootError === 'function') window.__burjHideBootError();
    window.__burjApp = app;
  } catch (err) {
    console.error(err);
    if (window.__burjBootTimer) clearTimeout(window.__burjBootTimer);
    if (app) {
      try {
        app.dispose();
      } catch (disposeErr) {
        console.error(disposeErr);
      }
    }
    fatal(
      '初始化失败',
      err && err.message ? err.message : String(err),
      err && err.stack ? err.stack : ''
    );
  }
}
