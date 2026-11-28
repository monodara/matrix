/**
 * src/main-stage4.js
 * 第四阶段入口（4A 粒子基础引擎）：真实建筑表面粒子采样、GPU 扩散与返回目标。
 * 按 M 切换 Day / Matrix；按 P 触发粒子演出；调试快捷键见 __burjParticles API。
 *
 * 依赖：
 *  - ./config.js                        CONFIG / createRng
 *  - ./burj-generator-stage2-final.js   BUILDING_GENERATORS（BurjKhalifaGenerator）
 *  - ./matrix-atlas.js / ./matrix-effect.js  Stage 3 叠加层（本阶段不修改）
 *  - ./particle-utils.js                纯函数（状态机 / 稳定 ID / 配额）
 *  - ./particle-system.js               Stage 4A 粒子引擎
 *
 * 引用的 DOM ID（均在 index-stage4.html 中定义）：
 *  viewport, loader, hud-mode, hud-height, hud-setbacks, hud-model-tris, hud-tris, hud-fps, hud-cam, hud-particles
 *  错误提示通过 index-stage4.html 中的 window.__burjShowError 显示。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { CONFIG, createRng } from './config.js';
import { BUILDING_GENERATORS } from './burj-generator-stage2-final.js';
import { createMatrixEffect } from './matrix-effect.js';
import { createParticleSystem } from './particle-system.js';
import { createModeController, MODE_LABEL, MODE } from './mode-controller.js';

function fatal(title, msg, detail) {
  if (typeof window.__burjShowError === 'function') {
    window.__burjShowError(title, msg, detail || '');
  } else {
    console.error(title, msg, detail);
  }
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

function formatInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** 等待浏览器至少完成一次绘制（保证加载提示在同步生成几何前可见） */
function nextPaint() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => setTimeout(finish, 0));
    // 后台标签页或被节流的渲染循环中 rAF 可能长时间不触发，兜底继续初始化
    setTimeout(finish, 300);
  });
}

class App {
  constructor(container) {
    this.container = container;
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
    this.matrix = null;
    this.matrixMode = false;
    this._dayVisuals = null;
    this._matrixBackground = new THREE.Color(0x020806);
    this.particles = null;
    this._particleStarted = false;
    this._debugView = 'both';
    this._colorByCategory = false;
    this.modeController = null;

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
      if (!el) console.warn(`[App] 未找到 HUD 元素：${key}`);
    }

    this._onResize = this._onResize.bind(this);
    this._onKeyDown = (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      // Stage 5：1/2/3/4 切换四模式；演出期间锁定切换
      if (this.particles?.state === 'INTACT') {
        const modes = { '1': MODE.DAY, '2': MODE.NIGHT, '3': MODE.GEOMETRY, '4': MODE.MATRIX };
        if (modes[k]) this.modeController?.setMode(modes[k]);
        if (k === 'm') {
          const next = this.modeController?.mode === MODE.MATRIX ? MODE.DAY : MODE.MATRIX;
          this.modeController?.setMode(next);
        }
      }
      if (k === 'p') this.particles?.toggle();
      if (k === 'r') this.particles?.reassemble();
      if (k === 'c') this.particles?.cancel();
      if (k === 'v') {
        const modes = ['building', 'particles', 'both', 'scattered'];
        const i = modes.indexOf(this._debugView);
        this._debugView = modes[(i + 1) % modes.length];
        this.particles?.setDebugView(this._debugView);
      }
      if (k >= '0' && k <= '8') this.particles?.setCategoryFilter(Number(k));
      if (k === '9') this.particles?.setCategoryFilter(null);
      if (k === 'x') {
        this._colorByCategory = !this._colorByCategory;
        this.particles?.setColorByCategory(this._colorByCategory);
      }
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
    this._initCamera();
    this._initEnvironment();
    this._initLights();
    this._initSite();
    this._initBuilding();
    this._buildCameraClearance();
    this.matrix = createMatrixEffect({
      scene: this.scene,
      generator: this.generator,
      options: { seed: CONFIG.seed }
    });
    // 保存 Day 视觉状态，Matrix 下压暗环境，切回时精确恢复
    const sky = this.scene.getObjectByName('sky') || null;
    this._dayVisuals = {
      exposure: this.renderer.toneMappingExposure,
      background: this.scene.background,
      environment: this.scene.environment,
      sky,
      skyVisible: sky ? sky.visible : true,
      sunShadow: this.sunLight ? this.sunLight.castShadow : true
    };
    const quality = new URLSearchParams(location.search).get('quality') || 'mid';
    this.particles = createParticleSystem({
      scene: this.scene,
      generator: this.generator,
      renderer: this.renderer,
      matrix: this.matrix,
      options: { quality, seed: CONFIG.seed }
    });
    window.__burjParticles = this.particles;
    this.modeController = createModeController({
      scene: this.scene,
      generator: this.generator,
      renderer: this.renderer,
      matrix: this.matrix
    });
    window.__burjModes = this.modeController;
    this._initControls();
    this._initEvents();
    this._initHudStatic();

    // 场景为静态：阴影贴图只在构建完成后更新一次
    this.renderer.shadowMap.needsUpdate = true;

    this.clock.start();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  /* ---------------------------------------------------------------- */
  /* 渲染器                                                            */
  /* ---------------------------------------------------------------- */
  _initRenderer() {
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: CONFIG.render.antialias,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      throw new Error('无法创建 WebGLRenderer：' + (err && err.message ? err.message : err));
    }
    if (!renderer.capabilities.isWebGL2) {
      renderer.dispose();
      throw new Error('当前环境未提供 WebGL 2.0 上下文。');
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = CONFIG.render.exposure;
    renderer.shadowMap.enabled = CONFIG.render.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;
  }

  /* ---------------------------------------------------------------- */
  /* 场景与太阳方向                                                    */
  /* ---------------------------------------------------------------- */
  _initScene() {
    const env = CONFIG.environment;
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
    const c = CONFIG.camera;
    const camera = new THREE.PerspectiveCamera(c.fov, window.innerWidth / window.innerHeight, c.near, c.far);
    camera.position.set(c.position[0], c.position[1], c.position[2]);
    camera.lookAt(c.target[0], c.target[1], c.target[2]);
    this.camera = camera;
  }

  /* ---------------------------------------------------------------- */
  /* 天空 + PMREM 环境反射                                             */
  /* ---------------------------------------------------------------- */
  _applySkyUniforms(sky) {
    const env = CONFIG.environment;
    const u = sky.material.uniforms;
    u.turbidity.value = env.turbidity;
    u.rayleigh.value = env.rayleigh;
    u.mieCoefficient.value = env.mieCoefficient;
    u.mieDirectionalG.value = env.mieDirectionalG;
    u.sunPosition.value.copy(this.sunDirection);
  }

  _initEnvironment() {
    const env = CONFIG.environment;

    // 可见天空（缩放至相机远裁剪面以内：盒子角点距离 ≈ 0.866 × scale）
    const sky = new Sky();
    sky.name = 'sky';
    sky.scale.setScalar(Math.min(25000, CONFIG.camera.far * 0.8));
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
    const env = CONFIG.environment;

    const hemi = new THREE.HemisphereLight(env.hemiSky, env.hemiGround, env.hemiIntensity);
    hemi.name = 'hemi';
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(env.sunColor, env.sunIntensity);
    sun.name = 'sun';
    // 以塔身中部为阴影焦点：塔高 828 m 在光源视平面上的投影约 828·cos(仰角)
    const focus = new THREE.Vector3(0, 414, 0);
    const distance = 1600;
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(this.sunDirection, distance);

    sun.castShadow = CONFIG.render.shadows;
    const size = CONFIG.render.shadowMapSize;
    sun.shadow.mapSize.set(size, size);
    const elev = THREE.MathUtils.degToRad(env.sunElevationDeg);
    const extent = Math.max(260, 828 * Math.cos(elev) * 0.5 + 140);
    const cam = sun.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 10;
    // 光线自焦点继续到达地面所需距离 + 余量
    cam.far = distance + focus.y / Math.max(0.1, Math.sin(elev)) + 400;
    cam.updateProjectionMatrix();
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.4;

    this.scene.add(sun, sun.target);
    this.sunLight = sun;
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
    const site = CONFIG.site;
    const rng = createRng(CONFIG.seed ^ 0x5a17e);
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
    const Generator = BUILDING_GENERATORS[CONFIG.building];
    if (!Generator) {
      throw new Error(
        `未注册的建筑生成器：${CONFIG.building}（可用：${Object.keys(BUILDING_GENERATORS).join(', ')}）`
      );
    }
    const t0 = performance.now();
    this.generator = new Generator({
      seed: CONFIG.seed,
      radialSegments: CONFIG.geometry.radialSegments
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
    const c = CONFIG.camera;
    const controls = new OrbitControls(this.camera, this.renderer.domElement);
    controls.target.set(c.target[0], c.target[1], c.target[2]);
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
    const step = 3.6;
    const height = Number(this.generator?.data?.totalHeight ?? this.generator?.data?.measuredHeight ?? 828);
    const bins = Math.max(1, Math.ceil((height + step) / step));
    const raw = new Float32Array(bins);
    const surfaces = this.generator?.getSurfaceGeometries?.() || [];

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
    const buildingHeight = Number(
      this.generator?.data?.totalHeight ??
      this.generator?.data?.measuredHeight ??
      828
    );
    const maxY = buildingHeight + 50;
    target.y = THREE.MathUtils.clamp(target.y, 0, maxY);
    const horiz = Math.hypot(target.x, target.z);
    const maxR = CONFIG.site.groundSize * 0.3;
    if (horiz > maxR) {
      const s = maxR / horiz;
      target.x *= s;
      target.z *= s;
    }
    if (this.camera.position.y < 2) this.camera.position.y = 2;
    this._pushCameraOutOfBuilding();
  }

  /**
   * Day / Matrix 模式切换。
   * Matrix 下隐藏整个幕墙组，让字符流直接附着在主体表面，避免玻璃反射与金属构件遮挡；
   * Day 下恢复幕墙。只改 Group.visible，不改任何建筑几何、材质或部件可见性。
   */
  _toggleMatrix() {
    if (!this.matrix || this.disposed) return;
    this.matrixMode = !this.matrixMode;

    // A2/A3：进入 Matrix 前重新采样真实状态，而不是使用 init() 时的旧快照
    if (this.matrixMode) {
      const sky = this.scene.getObjectByName('sky') || null;
      this._dayVisuals = {
        exposure: this.renderer.toneMappingExposure,
        background: this.scene.background,
        environment: this.scene.environment,
        sky,
        skyVisible: sky ? sky.visible : true,
        sunShadow: this.sunLight ? this.sunLight.castShadow : true,
        facadeVisible: this.generator?._facadeGroup?.visible ?? true
      };
    }

    this.matrix.setActive(this.matrixMode);
    const v = this._dayVisuals;
    if (v) {
      if (this.matrixMode) {
        // 字符 Shader 不含 tonemapping，压暗曝光只会让建筑/地面变暗，字符保持明亮
        this.renderer.toneMappingExposure = 0.18;
        this.scene.background = this._matrixBackground;
        this.scene.environment = null;
        if (v.sky) v.sky.visible = false;
        // 黑夜不应有日光的投影
        if (this.sunLight) this.sunLight.castShadow = false;
        if (this.generator && typeof this.generator.setFacadeVisible === 'function') {
          this.generator.setFacadeVisible(false);
        }
      } else {
        this.renderer.toneMappingExposure = v.exposure;
        this.scene.background = v.background;
        this.scene.environment = v.environment;
        if (v.sky) v.sky.visible = v.skyVisible;
        if (this.sunLight) {
          this.sunLight.castShadow = v.sunShadow;
          this.renderer.shadowMap.needsUpdate = true;
        }
        if (this.generator && typeof this.generator.setFacadeVisible === 'function') {
          this.generator.setFacadeVisible(v.facadeVisible ?? true);
        }
      }
    }
    setText(this.hud.mode, this.modeController ? MODE_LABEL[this.modeController.mode] : 'STAGE 5 · DAY');
  }

  /* ---------------------------------------------------------------- */
  /* 事件                                                              */
  /* ---------------------------------------------------------------- */
  _initEvents() {
    window.addEventListener('resize', this._onResize);
    window.addEventListener('orientationchange', this._onResize);
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('keydown', this._onKeyDown);
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _onResize() {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio));
    this.renderer.setSize(w, h);
    if (this.matrix) this.matrix.resize();
  }

  /* ---------------------------------------------------------------- */
  /* HUD                                                               */
  /* ---------------------------------------------------------------- */
  _initHudStatic() {
    const s = this.buildingStats;
    setText(this.hud.mode, this.modeController ? MODE_LABEL[this.modeController.mode] : 'STAGE 5 · DAY');
    if (s) {
      const data = this.generator && this.generator.data;
      const height = Number(data?.totalHeight ?? data?.measuredHeight ?? 828);
      const setbacks = data?.setbacks?.length ?? 0;

      setText(this.hud.height, `${height.toFixed(1)} m`);
      setText(this.hud.setbacks, `${setbacks}`);
      setText(this.hud.modelTris, formatInt(s.triangles));
    }
  }

  _updateHud() {
    setText(this.hud.fps, this.fps.value > 0 ? this.fps.value.toFixed(0) : '—');
    setText(this.hud.tris, formatInt(this.renderer.info.render.triangles));
    const p = this.camera.position;
    setText(this.hud.cam, `${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(0)}`);
    if (this.hud.particles && this.particles) {
      const s = this.particles.getStats();
      let text = '—';
      if (s.ready) {
        text = `${formatInt(s.total)} · ${s.state} · ${Math.round(s.progress * 100)}% · ${s.sampleMs}ms · DC ${this.renderer.info.render.calls}`;
      } else if (s.preparing) {
        text = 'PREPARING…';
      }
      setText(this.hud.particles, text);
    }
  }

  /* ---------------------------------------------------------------- */
  /* 动画循环                                                          */
  /* ---------------------------------------------------------------- */
  _frame() {
    if (this.disposed) return;
    const delta = Math.min(this.clock.getDelta(), 1);

    this.controls.update();
    this._constrainCamera();
    if (this.modeController) this.modeController.update(delta);
    if (this.matrix) this.matrix.update(delta);
    // 首帧后再启动粒子采样，避免阻塞建筑首次渲染
    if (this.particles && !this._particleStarted) {
      this._particleStarted = true;
      this.particles.prepare();
    }
    if (this.particles) this.particles.update(delta);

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

    if (this.particles) {
      this.particles.dispose();
      this.particles = null;
      if (window.__burjParticles) window.__burjParticles = null;
    }
    if (this.modeController) {
      this.modeController.dispose();
      this.modeController = null;
      if (window.__burjModes) window.__burjModes = null;
    }
    if (this.matrix) {
      this.matrix.dispose();
      this.matrix = null;
    }

    if (this.renderer) {
      this.renderer.setAnimationLoop(null);
      this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLost, false);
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
      if (d && typeof d.dispose === 'function') d.dispose();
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
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */
async function boot() {
  if (window.__burjNoWebGL2) {
    // index-stage3.html 预检测已显示错误信息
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
    app = new App(container);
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

boot();