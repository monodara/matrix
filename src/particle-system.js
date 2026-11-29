/**
 * src/particle-system.js
 * Stage 4A：粒子基础引擎
 *
 * 从真实建筑几何采样目标位置/法线/类别，生成确定性稳定 ID（Uint32），
 * 用单个 THREE.Points + ShaderMaterial 在 GPU 上完成扩散与返回，不逐帧上传位置。
 *
 * 4A 范围：不含建筑 Dissolve Shader、不修改 Matrix Shader、不做 4B/4C 模式融合。
 */

import * as THREE from 'three';
import { createRng } from './config.js';
import { createDissolveController, releaseThreshold } from './dissolve-material.js';
import {
  CATEGORY,
  CATEGORY_COUNT,
  CATEGORY_NAMES,
  STATE,
  ACTION,
  encodeStableId,
  allocateCounts,
  transitionFor,
  settleState
} from './particle-utils.js';

const CATEGORY_NAMES_FROZEN = Object.freeze(CATEGORY_NAMES.slice());

const DEFAULT_QUALITY = Object.freeze({
  low: 20000,
  mid: 60000,
  high: 150000
});

const WEIGHTS = [50, 8, 7, 20, 7, 5, 3, 1, 1];
const MIN_QUOTAS = [0, 200, 200, 0, 0, 100, 100, 100, 100];
const MAX_RATIOS = [0.60, 0.12, 0.12, 0.30, 0.12, 0.12, 0.10, 0.06, 0.06];

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uSpread;
  uniform float uDrift;
  uniform float uFloatSpeed;
  uniform float uFloatMax;
  uniform float uFloatTime;
  uniform float uRadialSpread;
  uniform float uPointSize;
  uniform float uPixelRatio;

  attribute vec3 aScatter;
  attribute float aDelay;
  attribute float aSpin;
  attribute float aCategory;
  attribute float aRelease;

  varying float vCategory;
  varying float vAlpha;
  varying float vLocal;

  void main() {
    // 4B：建筑片元与粒子共用 aRelease 阈值，保证局部消失与粒子释放严格同步
    float local = clamp((uProgress - aRelease) / max(0.001, 1.0 - aRelease), 0.0, 1.0);
    float ease = local * local * (3.0 - 2.0 * local);
    float activity = smoothstep(0.0, 0.15, local);

    // aDelay 只驱动漂浮相位，不影响扩散进度，保证所有粒子同步
    float phase = aDelay * 6.28318530718 + aSpin * 1.7;
    // 只保留水平漂移；垂直方向交给持续上升，避免上下振荡造成“落下”错觉
    vec3 drift = vec3(
      sin(uTime * 0.71 + position.y * 0.031 + phase),
      0.0,
      sin(uTime * 0.61 + position.z * 0.041 + phase)
    ) * uDrift * activity;

    // 持续上升，不设上限；径向扩散渐进展开，避免瞬间形成圆环
    float rise = uFloatTime * uFloatSpeed * activity;
    float spreadProgress = clamp(uFloatTime / 5.0, 0.0, 1.0);
    vec3 radial = normalize(vec3(position.x, 0.0, position.z) + vec3(0.0001, 0.0, 0.0001));
    // 只向上半空间扩散：避免一半粒子向下散开造成“下落”错觉
    vec3 scatterDir = vec3(aScatter.x, abs(aScatter.y), aScatter.z);
    vec3 pos = position + scatterDir * uSpread * ease + radial * uRadialSpread * spreadProgress * activity + drift + vec3(0.0, rise, 0.0);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // 释放后逐渐变细，避免大量粒子叠加成实心色块
    float size = uPointSize * uPixelRatio * (800.0 / max(1.0, -mv.z)) * mix(1.0, 0.5, local);
    gl_PointSize = clamp(size, 1.0, 64.0);

    vLocal = local;
    vCategory = aCategory;
    // 飘得越远越淡，最终完全消失（不再停留在空中）
    float fade = 1.0 - clamp(rise / uFloatMax, 0.0, 1.0);
    vAlpha = mix(0.45, 1.0, ease) * mix(1.0, 0.65, local) * fade;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uColorByCategory;
  uniform float uCategoryFilter;
  uniform float uHideFacade;

  varying float vCategory;
  varying float vAlpha;
  varying float vLocal;

  vec3 palette(float k) {
    if (k < 0.5) return vec3(0.36, 0.78, 1.00); // tower
    if (k < 1.5) return vec3(1.00, 0.82, 0.36); // spire
    if (k < 2.5) return vec3(0.60, 1.00, 0.55); // podium
    if (k < 3.5) return vec3(0.35, 1.00, 0.80); // glass
    if (k < 4.5) return vec3(0.95, 0.55, 1.00); // podiumGlass
    if (k < 5.5) return vec3(1.00, 0.55, 0.35); // louvre
    if (k < 6.5) return vec3(0.55, 0.65, 1.00); // fin
    if (k < 7.5) return vec3(1.00, 0.90, 0.40); // trim
    return vec3(1.00, 0.40, 0.55);              // entrance
  }

  void main() {
    // 4C：Matrix 模式下幕墙整体隐藏，对应类别粒子也不应无故变可见
    if (uHideFacade > 0.5 && vCategory >= 3.0 && vCategory <= 6.0) discard;
    if (vLocal <= 0.0) discard; // 建筑尚未溶解的区域不显示粒子
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    if (uCategoryFilter >= 0.0 && abs(vCategory - uCategoryFilter) > 0.5) discard;

    float soft = smoothstep(0.5, 0.12, d);
    vec3 c = uColorByCategory > 0.5 ? palette(vCategory) : uColor;
    gl_FragColor = vec4(c, soft * vAlpha * uOpacity);
    #include <colorspace_fragment>
  }
`;

/** 读取几何三角形并做面积加权采样；matrixWorld 可为 null（视为单位阵） */
function sampleGeometry(geometry, matrixWorld, count, seed, category, sink) {
  if (!geometry || !count) return 0;
  const pos = geometry.attributes.position;
  if (!pos) return 0;
  const idx = geometry.index;
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 0) return 0;

  const normalMatrix = new THREE.Matrix3();
  if (matrixWorld) normalMatrix.getNormalMatrix(matrixWorld);
  else normalMatrix.identity();

  const cum = new Float64Array(triCount);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  let total = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    e1.subVectors(b, a);
    e2.subVectors(c, a).cross(e1);
    total += e2.length() * 0.5;
    cum[t] = total;
  }
  if (total <= 0) return 0;

  const rng = createRng((seed ^ (category * 0x9e3779b9)) >>> 0);
  let written = 0;
  const point = new THREE.Vector3();
  for (let k = 0; k < count && sink.cursor < sink.capacity; k++) {
    const target = rng() * total;
    let lo = 0;
    let hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const i0 = idx ? idx.getX(lo * 3) : lo * 3;
    const i1 = idx ? idx.getX(lo * 3 + 1) : lo * 3 + 1;
    const i2 = idx ? idx.getX(lo * 3 + 2) : lo * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    // 面法线必须基于原始三角形顶点，不能用插值后的点
    e1.subVectors(b, a);
    e2.subVectors(c, a).cross(e1).normalize();
    let u = rng();
    let v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    point.set(
      a.x * w + b.x * u + c.x * v,
      a.y * w + b.y * u + c.y * v,
      a.z * w + b.z * u + c.z * v
    );
    if (matrixWorld) point.applyMatrix4(matrixWorld);
    e2.applyMatrix3(normalMatrix).normalize();
    const o = sink.cursor * 3;
    sink.position[o] = point.x;
    sink.position[o + 1] = point.y;
    sink.position[o + 2] = point.z;
    sink.normal[o] = e2.x;
    sink.normal[o + 1] = e2.y;
    sink.normal[o + 2] = e2.z;
    sink.id[sink.cursor] = encodeStableId(category, sink.categoryIndex[category]++);
    sink.category[sink.cursor] = category;
    sink.cursor++;
    written++;
  }
  return written;
}

/** InstancedMesh 采样：与 sampleFacade 同构，但支持非均匀缩放的法线变换 */
function sampleInstanced(mesh, count, seed, category, sink) {
  if (!mesh || !mesh.isInstancedMesh || !count) return 0;
  const matrix = mesh.instanceMatrix.array;
  const localNormalMatrix = new THREE.Matrix3();
  const instMat = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const O = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const cum = new Float64Array(mesh.count);
  let total = 0;
  for (let i = 0; i < mesh.count; i++) {
    const o = i * 16;
    X.set(matrix[o], matrix[o + 1], matrix[o + 2]);
    Y.set(matrix[o + 4], matrix[o + 5], matrix[o + 6]);
    tmp.crossVectors(X, Y);
    total += tmp.length();
    cum[i] = total;
  }
  if (total <= 0) return 0;

  const rng = createRng((seed ^ (category * 0x85ebca6b)) >>> 0);
  let written = 0;
  for (let k = 0; k < count && sink.cursor < sink.capacity; k++) {
    const target = rng() * total;
    let lo = 0;
    let hi = mesh.count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    const o = lo * 16;
    X.set(matrix[o], matrix[o + 1], matrix[o + 2]);
    Y.set(matrix[o + 4], matrix[o + 5], matrix[o + 6]);
    Z.set(matrix[o + 8], matrix[o + 9], matrix[o + 10]);
    O.set(matrix[o + 12], matrix[o + 13], matrix[o + 14]);
    const u = rng() - 0.5;
    const v = rng();
    O.addScaledVector(X, u).addScaledVector(Y, v).addScaledVector(Z, 0.05);
    // generator.group 无变换，instanceMatrix 已是世界变换；法线用逆转置处理非均匀缩放
    instMat.fromArray(matrix, o);
    localNormalMatrix.getNormalMatrix(instMat);
    nrm.set(Z.x, Z.y, Z.z).normalize().applyMatrix3(localNormalMatrix).normalize();

    const po = sink.cursor * 3;
    sink.position[po] = O.x;
    sink.position[po + 1] = O.y;
    sink.position[po + 2] = O.z;
    sink.normal[po] = nrm.x;
    sink.normal[po + 1] = nrm.y;
    sink.normal[po + 2] = nrm.z;
    sink.id[sink.cursor] = encodeStableId(category, sink.categoryIndex[category]++);
    sink.category[sink.cursor] = category;
    sink.cursor++;
    written++;
  }
  return written;
}

/**
 * 创建 Stage 4A 粒子系统。
 * @param {object} ctx {scene, generator, renderer, options}
 */
export function createParticleSystem({ scene, generator, renderer, matrix = null, visibility = null, options = {} }) {
  const qualityName = options.quality || 'mid';
  const total = Math.max(1000, Math.floor(options.particleCount || DEFAULT_QUALITY[qualityName] || DEFAULT_QUALITY.mid));
  const seed = Number.isFinite(options.seed) ? options.seed : 20100104;
  const totalHeight = Number(generator?.data?.totalHeight || 828);
  const counts = allocateCounts(total, WEIGHTS, MIN_QUOTAS, MAX_RATIOS);

  let maxPointSize = 64;
  if (renderer && renderer.getContext) {
    const gl = renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    if (range && range[1]) maxPointSize = Math.min(64, Math.max(8, range[1]));
  }

  const sink = {
    cursor: 0,
    capacity: total,
    categoryIndex: new Int32Array(CATEGORY_COUNT),
    position: new Float32Array(total * 3),
    normal: new Float32Array(total * 3),
    scatter: new Float32Array(total * 3),
    id: new Uint32Array(total),
    category: new Float32Array(total),
    delay: new Float32Array(total),
    spin: new Float32Array(total),
    release: new Float32Array(total)
  };

  const categoryCounts = new Array(CATEGORY_COUNT).fill(0);
  let countsSnapshot = null; // getStats() 的缓存，避免每次 HUD 刷新都复制数组
  let sampleMs = 0;
  let state = STATE.INTACT;
  let target = 0;
  let progress = 0;
  let disposed = false;
  let ready = false;
  let preparing = false;

  const uniforms = {
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uSpread: { value: 300 },
    uDrift: { value: 18 },
    uFloatSpeed: { value: 60 },
    uFloatMax: { value: 480 },
    uFloatTime: { value: 0 },
    uRadialSpread: { value: 140 },
    uPointSize: { value: 5.0 },
    uPixelRatio: { value: Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1) },
    uColor: { value: new THREE.Color(0x39ff6a) },
    uOpacity: { value: 0.85 },
    uColorByCategory: { value: 0 },
    uCategoryFilter: { value: -1 },
    uHideFacade: { value: 0 }
  };

  let material = null;
  let geometry = null;
  let points = null;
  const dissolve = createDissolveController({ scene, generator, renderer });
  const matrixEffect = matrix;

  function fillScatter() {
    for (let i = 0; i < total; i++) {
      const idx = sink.id[i] & 0x00ffffff;
      const theta = (idx / 0x00ffffff) * Math.PI * 2;
      const z = (((idx >>> 4) & 0xffff) / 0xffff) * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const o = i * 3;
      sink.scatter[o] = Math.cos(theta) * r;
      sink.scatter[o + 1] = z;
      sink.scatter[o + 2] = Math.sin(theta) * r;
      // delay / spin 只影响漂浮相位；扩散进度始终同步
      sink.delay[i] = (idx & 0xffff) / 0xffff;
      sink.spin[i] = ((idx >>> 8) & 0xffff) / 0xffff;
      // 4B：与建筑 Dissolve Shader 共用同一阈值函数（世界坐标 + 3D 噪声）
      sink.release[i] = releaseThreshold(
        [sink.position[i * 3], sink.position[i * 3 + 1], sink.position[i * 3 + 2]],
        totalHeight
      );
    }
  }

  function buildGpuObjects() {
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(sink.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(sink.normal, 3));
    geometry.setAttribute('aScatter', new THREE.BufferAttribute(sink.scatter, 3));
    geometry.setAttribute('aDelay', new THREE.BufferAttribute(sink.delay, 1));
    geometry.setAttribute('aSpin', new THREE.BufferAttribute(sink.spin, 1));
    geometry.setAttribute('aCategory', new THREE.BufferAttribute(sink.category, 1));
    geometry.setAttribute('aRelease', new THREE.BufferAttribute(sink.release, 1));
    geometry.setAttribute('aStableId', new THREE.BufferAttribute(sink.id, 1));
    geometry.setDrawRange(0, total);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 414, 0), 1600);

    material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      name: 'stage4a-particles'
    });

    points = new THREE.Points(geometry, material);
    points.name = 'stage4a-particles';
    points.frustumCulled = false;
    points.visible = false;
    scene.add(points);
    ready = true;
  }

  function applyTransition(action) {
    if (disposed) return false;
    const t = transitionFor(state, action);
    if (!t) return false;
    state = t.state;
    target = t.target;
    if (t.state === STATE.DISINTEGRATING) dissolve.beginShadowless();
    if (points) points.visible = true;
    return true;
  }

  const api = {
    get ready() { return ready; },
    get preparing() { return preparing; },
    get state() { return state; },
    get progress() { return progress; },
    get total() { return total; },

    /** 启动延迟分片采样（首帧后由主程序调用） */
    prepare() {
      if (disposed || ready || preparing) return;
      preparing = true;
      countsSnapshot = null;
      const started = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      const surfaces = generator?.getSurfaceGeometries?.() || [];
      const meshes = generator?.getFacadeMeshes?.() || {};
      const t0 = Math.round(started);

      // 每步之间让出事件循环，避免阻塞首帧
      const steps = [];
      steps.push(() => {
        const wanted = [counts[CATEGORY.TOWER], counts[CATEGORY.SPIRE], counts[CATEGORY.PODIUM]];
        surfaces.forEach((s, i) => {
          const n = sampleGeometry(s.geometry, s.matrixWorld || generator.group.matrixWorld, wanted[i], seed, i, sink);
          categoryCounts[i] += n;
        });
      });
      steps.push(() => {
        if (!generator.sampleFacade) return;
        // 按样式分别采样，保证每一类都有配额，并覆盖 CROWN_LOUVRE=3
        const groups = [
          { cat: CATEGORY.GLASS, styles: [0], n: counts[CATEGORY.GLASS], seed: seed },
          { cat: CATEGORY.PODIUM_GLASS, styles: [1], n: counts[CATEGORY.PODIUM_GLASS], seed: seed + 101 },
          { cat: CATEGORY.LOUVRE, styles: [2, 3], n: counts[CATEGORY.LOUVRE], seed: seed + 202 }
        ];
        for (const g of groups) {
          if (g.n <= 0) continue;
          const facade = generator.sampleFacade(g.n, { styles: g.styles, seed: g.seed });
          if (!facade) continue;
          for (let k = 0; k < facade.count && sink.cursor < total; k++) {
            const o = sink.cursor * 3;
            sink.position[o] = facade.positions[k * 3];
            sink.position[o + 1] = facade.positions[k * 3 + 1];
            sink.position[o + 2] = facade.positions[k * 3 + 2];
            sink.normal[o] = facade.normals[k * 3];
            sink.normal[o + 1] = facade.normals[k * 3 + 1];
            sink.normal[o + 2] = facade.normals[k * 3 + 2];
            sink.id[sink.cursor] = encodeStableId(g.cat, sink.categoryIndex[g.cat]++);
            categoryCounts[g.cat]++;
            sink.category[sink.cursor] = g.cat;
            sink.cursor++;
          }
        }
      });
      steps.push(() => {
        const n = counts[CATEGORY.FIN];
        const got = sampleInstanced(meshes.fins, n, seed, CATEGORY.FIN, sink);
        categoryCounts[CATEGORY.FIN] += got;
      });
      steps.push(() => {
        const n = counts[CATEGORY.TRIM];
        const got = sampleGeometry(meshes.trim?.geometry, meshes.trim?.matrixWorld, n, seed, CATEGORY.TRIM, sink);
        categoryCounts[CATEGORY.TRIM] += got;
      });
      steps.push(() => {
        const group = generator.group?.getObjectByName?.('entrances');
        if (!group) return;
        group.updateMatrixWorld(true);
        const children = [];
        group.traverse((c) => { if (c.isMesh && c.geometry) children.push(c); });
        if (!children.length) return;
        const n = counts[CATEGORY.ENTRANCE];
        for (let i = 0; i < n && sink.cursor < total; i++) {
          const mesh = children[i % children.length];
          const before = sink.cursor;
          sampleGeometry(mesh.geometry, mesh.matrixWorld, 1, seed + i * 7919, CATEGORY.ENTRANCE, sink);
          categoryCounts[CATEGORY.ENTRANCE] += sink.cursor - before;
        }
      });
      steps.push(() => {
        // 未填满的部分用 tower 表面补齐，保证 drawRange 全部有效
        while (sink.cursor < total) {
          const before = sink.cursor;
          const got = sampleGeometry(surfaces[0]?.geometry, generator.group.matrixWorld, 1, seed + sink.cursor * 104729, CATEGORY.TOWER, sink);
          categoryCounts[CATEGORY.TOWER] += sink.cursor - before;
          if (!got) break;
        }
        fillScatter();
        buildGpuObjects();
        sampleMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        countsSnapshot = null;
        preparing = false;
      });

      let i = 0;
      const runNext = () => {
        if (disposed || i >= steps.length) return;
        try {
          steps[i++]();
        } catch (err) {
          console.error('[Stage4A] 采样失败：', err);
          preparing = false;
          return;
        }
        if (disposed) return;
        if (i < steps.length) setTimeout(runNext, 0);
      };
      setTimeout(runNext, 0);
    },

    update(dt) {
      if (disposed) return;
      const d = Math.min(Math.max(dt || 0, 0), 0.05);
      uniforms.uTime.value += d;
      // 漂浮时间只在演出期间累加，重组后归零，保证回到目标无残留
      if (progress > 0) uniforms.uFloatTime.value = Math.min(uniforms.uFloatTime.value + d, 20);
      else uniforms.uFloatTime.value = 0;
      if (!ready) return;
      if (Math.abs(progress - target) > 1e-5) {
        const speed = 1 / 2.2; // 完整演出约 2.2 秒
        const step = Math.min(Math.abs(target - progress), speed * d);
        progress += Math.sign(target - progress) * step;
        uniforms.uProgress.value = progress;
        // 建筑溶解与粒子释放使用同一 progress 和同一 aRelease 阈值
        dissolve.setDissolve(progress);
        // 4C：Matrix 激活时字符随同一进度消失；幕墙类别粒子保持隐藏
        uniforms.uHideFacade.value = matrixEffect && matrixEffect.active ? 1 : 0;
        if (matrixEffect && matrixEffect.active) matrixEffect.setDissolve(progress);
      }
      // 进度到达端点后无条件结算状态（否则最后一帧 state 会停留在过渡态）
      state = settleState(state, progress);
      if (state === STATE.INTACT && dissolve.applied) dissolve.reset();
    },

    disintegrate() { return applyTransition(ACTION.DISINTEGRATE); },
    reassemble() { return applyTransition(ACTION.REASSEMBLE); },
    toggle() { return applyTransition(ACTION.TOGGLE); },
    cancel() { return applyTransition(ACTION.CANCEL); },

    /** 调试：直接设置进度 [0,1] */
    setProgress(value) {
      if (disposed || !ready) return;
      progress = Math.max(0, Math.min(1, Number(value) || 0));
      target = progress;
      uniforms.uProgress.value = progress;
      uniforms.uHideFacade.value = matrixEffect && matrixEffect.active ? 1 : 0;
      if (matrixEffect && matrixEffect.active) matrixEffect.setDissolve(progress);
      if (progress > 0) {
        dissolve.beginShadowless();
        dissolve.setDissolve(progress);
      } else {
        dissolve.reset();
        uniforms.uFloatTime.value = 0;
      }
      // 中间进度必须落在过渡态，否则 settleState() 永远无法纠正，留下“半溶解但 INTACT”的不可表示状态
      state = progress >= 1 - 1e-6 ? STATE.PARTICLES
        : progress <= 1e-6 ? STATE.INTACT
        : STATE.DISINTEGRATING;
      points.visible = true;
    },

    getProgress() { return progress; },

    /** 4B：缓冲区粒子数固定，档位通过视觉参数调节（粒子数在 4A 初始化时确定） */
    setQuality(level) {
      if (disposed) return;
      const presets = {
        low: { pointSize: 3.5, drift: 8, spread: 180 },
        mid: { pointSize: 5, drift: 18, spread: 300 },
        high: { pointSize: 7, drift: 26, spread: 420 }
      };
      const p = presets[level];
      if (!p) return;
      uniforms.uPointSize.value = Math.min(maxPointSize, p.pointSize);
      uniforms.uDrift.value = p.drift;
      uniforms.uSpread.value = p.spread;
    },

    /** 调试视图：'building' | 'particles' | 'both' | 'scattered' */
    setDebugView(mode) {
      if (disposed || !ready) return;
      const showBuilding = mode === 'building' || mode === 'both';
      const showParticles = mode !== 'building';
      // 可见性由共享控制器统一写入，避免与模式切换互相覆盖
      if (visibility) visibility.setDebugVisible(showBuilding);
      else if (generator.group) generator.group.visible = showBuilding;
      points.visible = showParticles;
      if (mode === 'scattered') this.setProgress(1);
      if (mode === 'particles' || mode === 'both') this.setProgress(0);
    },

    setColorByCategory(enabled) {
      uniforms.uColorByCategory.value = enabled ? 1 : 0;
    },

    setCategoryFilter(category) {
      uniforms.uCategoryFilter.value = category == null ? -1 : Math.max(0, Math.min(CATEGORY_COUNT - 1, category));
    },

    setOptions(patch = {}) {
      if (disposed || !patch) return;
      if (Number.isFinite(patch.spread)) uniforms.uSpread.value = patch.spread;
      if (Number.isFinite(patch.drift)) uniforms.uDrift.value = patch.drift;
      if (Number.isFinite(patch.floatSpeed)) uniforms.uFloatSpeed.value = patch.floatSpeed;
      if (Number.isFinite(patch.floatMax)) uniforms.uFloatMax.value = patch.floatMax;
      if (Number.isFinite(patch.radialSpread)) uniforms.uRadialSpread.value = patch.radialSpread;
      if (Number.isFinite(patch.pointSize)) uniforms.uPointSize.value = Math.min(maxPointSize, patch.pointSize);
      if (Number.isFinite(patch.opacity)) uniforms.uOpacity.value = patch.opacity;
      if (Number.isFinite(patch.pixelRatio)) uniforms.uPixelRatio.value = patch.pixelRatio;
    },

    getStats() {
      return {
        total,
        prepared: sink.cursor,
        categoryCounts: countsSnapshot || (countsSnapshot = categoryCounts.slice()),
        categoryNames: CATEGORY_NAMES_FROZEN,
        sampleMs: Math.round(sampleMs),
        state,
        progress: +progress.toFixed(3),
        ready,
        maxPointSize
      };
    },

    /** 幂等释放：只释放自有资源，不碰建筑 */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (points && points.parent) points.parent.remove(points);
      if (geometry) geometry.dispose();
      if (material) material.dispose();
      dissolve.dispose();
      points = null;
      geometry = null;
      material = null;
      ready = false;
      preparing = false;
    }
  };

  return api;
}
