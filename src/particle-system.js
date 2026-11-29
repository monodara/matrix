/**
 * src/particle-system.js
 * Stage 4A / 6B.3：通用粒子系统。
 *
 * 从真实建筑几何/幕墙采样得到 Building Local 的目标位置、法线、类别与稳定 ID，
 * 用单个 THREE.Points + ShaderMaterial 在 GPU 上完成扩散与返回，不逐帧上传位置。
 * 粒子 Points 挂在 scene 下，但其 modelMatrix 每帧复制建筑 root 的 matrixWorld，
 * 因此建筑移动时粒子跟随，且隐藏建筑 root 不会隐藏粒子。
 */

import * as THREE from 'three';
import { createRng } from './config.js';
import { createDissolveController, NOISE_GLSL } from './dissolve-material.js';
import { releaseThreshold } from './world/dissolve-options.js';
import {
  CATEGORY,
  CATEGORY_COUNT,
  CATEGORY_NAMES,
  STATE,
  ACTION,
  encodeStableId,
  decodeStableId,
  allocateCounts,
  transitionFor,
  settleState
} from './particle-utils.js';

const CATEGORY_NAMES_FROZEN = Object.freeze(CATEGORY_NAMES.slice());

const DEFAULT_QUALITY = Object.freeze({ low: 20000, mid: 60000, high: 150000 });
const DEFAULT_WEIGHTS = Object.freeze([50, 8, 7, 20, 7, 5, 3, 1, 1]);
const DEFAULT_MIN_QUOTAS = Object.freeze([0, 200, 200, 0, 0, 100, 100, 100, 100]);
const DEFAULT_MAX_RATIOS = Object.freeze([0.60, 0.12, 0.12, 0.30, 0.12, 0.12, 0.10, 0.06, 0.06]);

/** 实际 Particle Vertex Shader；测试脚本直接复用它，不另写模拟函数 */
export const PARTICLE_VERTEX_SHADER = /* glsl */ `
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
  uniform float uReleaseBaseY;
  uniform float uReleaseHeight;
  uniform float uReleaseNoiseScale;
  uniform float uReleaseHeightWeight;
  uniform float uReleaseNoiseWeight;
  uniform float uReleaseSeedOffset;
  uniform float uUseGpuRelease;

  ${NOISE_GLSL}

  attribute vec3 aScatter;
  attribute float aDelay;
  attribute float aSpin;
  attribute float aCategory;
  attribute float aRelease;

  varying float vCategory;
  varying float vAlpha;
  varying float vLocal;
  varying float vRelease;

  void main() {
    // 6B.3.2：与建筑/Matrix 使用同一份 GLSL 阈值函数；position 是原始 Building Local 表面目标
    float release = aRelease;
    if (uUseGpuRelease > 0.5) {
      release = s4b_release_ex(position, uReleaseBaseY, uReleaseHeight,
        uReleaseNoiseScale, uReleaseHeightWeight, uReleaseNoiseWeight, uReleaseSeedOffset);
    }
    vRelease = release;
    float local = clamp((uProgress - release) / max(0.001, 1.0 - release), 0.0, 1.0);
    float ease = local * local * (3.0 - 2.0 * local);
    float activity = smoothstep(0.0, 0.15, local);

    float phase = aDelay * 6.28318530718 + aSpin * 1.7;
    vec3 drift = vec3(
      sin(uTime * 0.71 + position.y * 0.031 + phase),
      0.0,
      sin(uTime * 0.61 + position.z * 0.041 + phase)
    ) * uDrift * activity;

    float rise = uFloatTime * uFloatSpeed * activity;
    float spreadProgress = clamp(uFloatTime / 5.0, 0.0, 1.0);
    vec3 radial = normalize(vec3(position.x, 0.0, position.z) + vec3(0.0001, 0.0, 0.0001));
    vec3 scatterDir = vec3(aScatter.x, abs(aScatter.y), aScatter.z);
    vec3 pos = position + scatterDir * uSpread * ease + radial * uRadialSpread * spreadProgress * activity + drift + vec3(0.0, rise, 0.0);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float size = uPointSize * uPixelRatio * (800.0 / max(1.0, -mv.z)) * mix(1.0, 0.5, local);
    gl_PointSize = clamp(size, 1.0, 64.0);

    vLocal = local;
    vCategory = aCategory;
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
    if (k < 0.5) return vec3(0.36, 0.78, 1.00);
    if (k < 1.5) return vec3(1.00, 0.82, 0.36);
    if (k < 2.5) return vec3(0.60, 1.00, 0.55);
    if (k < 3.5) return vec3(0.35, 1.00, 0.80);
    if (k < 4.5) return vec3(0.95, 0.55, 1.00);
    if (k < 5.5) return vec3(1.00, 0.55, 0.35);
    if (k < 6.5) return vec3(0.55, 0.65, 1.00);
    if (k < 7.5) return vec3(1.00, 0.90, 0.40);
    return vec3(1.00, 0.40, 0.55);
  }

  void main() {
    if (uHideFacade > 0.5 && vCategory >= 3.0 && vCategory <= 6.0) discard;
    if (vLocal <= 0.0) discard;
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

/** 面积加权采样；relative 把几何变换到 Building Local（null 表示直接用 matrixWorld/单位阵） */
function sampleGeometry(geometry, relative, count, seed, category, sink) {
  if (!geometry || !count) return 0;
  const pos = geometry.attributes.position;
  if (!pos) return 0;
  const idx = geometry.index;
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 0) return 0;

  const normalMatrix = new THREE.Matrix3();
  if (relative) normalMatrix.getNormalMatrix(relative); else normalMatrix.identity();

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
  if (!Number.isFinite(total) || total <= 0) return 0;

  const rng = createRng((seed ^ (category * 0x9e3779b9)) >>> 0);
  let written = 0;
  const point = new THREE.Vector3();
  for (let k = 0; k < count && sink.cursor < sink.capacity; k++) {
    const target = rng() * total;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1; else hi = mid;
    }
    const i0 = idx ? idx.getX(lo * 3) : lo * 3;
    const i1 = idx ? idx.getX(lo * 3 + 1) : lo * 3 + 1;
    const i2 = idx ? idx.getX(lo * 3 + 2) : lo * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    e1.subVectors(b, a);
    e2.subVectors(c, a).cross(e1).normalize();
    let u = rng(), v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    point.set(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v);
    if (relative) point.applyMatrix4(relative);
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

/** InstancedMesh 采样：relative * instanceMatrix，支持非均匀缩放的法线逆转置 */
function sampleInstanced(mesh, relative, count, seed, category, sink) {
  if (!mesh || !mesh.isInstancedMesh || !count) return 0;
  const matrix = mesh.instanceMatrix.array;
  const cum = new Float64Array(mesh.count);
  const tmp = new THREE.Vector3();
  const X = new THREE.Vector3(), Y = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i < mesh.count; i++) {
    X.set(matrix[i * 16], matrix[i * 16 + 1], matrix[i * 16 + 2]);
    Y.set(matrix[i * 16 + 4], matrix[i * 16 + 5], matrix[i * 16 + 6]);
    tmp.crossVectors(X, Y);
    total += tmp.length();
    cum[i] = total;
  }
  if (!Number.isFinite(total) || total <= 0) return 0;

  const rng = createRng((seed ^ (category * 0x85ebca6b)) >>> 0);
  const instMat = new THREE.Matrix4();
  const full = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const O = new THREE.Vector3(), Z = new THREE.Vector3(), nrm = new THREE.Vector3();
  let written = 0;
  for (let k = 0; k < count && sink.cursor < sink.capacity; k++) {
    const target = rng() * total;
    let lo = 0, hi = mesh.count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < target) lo = mid + 1; else hi = mid;
    }
    instMat.fromArray(matrix, lo * 16);
    full.copy(relative || new THREE.Matrix4()).multiply(instMat);
    const m = full.elements;
    X.set(m[0], m[1], m[2]);
    Y.set(m[4], m[5], m[6]);
    Z.set(m[8], m[9], m[10]);
    O.set(m[12], m[13], m[14]);
    const u = rng() - 0.5, v = rng();
    O.addScaledVector(X, u).addScaledVector(Y, v).addScaledVector(Z, 0.05);
    normalMat.getNormalMatrix(full);
    nrm.set(Z.x, Z.y, Z.z).normalize().applyMatrix3(normalMat).normalize();
    const po = sink.cursor * 3;
    sink.position[po] = O.x; sink.position[po + 1] = O.y; sink.position[po + 2] = O.z;
    sink.normal[po] = nrm.x; sink.normal[po + 1] = nrm.y; sink.normal[po + 2] = nrm.z;
    sink.id[sink.cursor] = encodeStableId(category, sink.categoryIndex[category]++);
    sink.category[sink.cursor] = category;
    sink.cursor++;
    written++;
  }
  return written;
}

/**
 * @param {object} ctx {scene, generator, building?, renderer, matrix?, visibility?, options?}
 */
export function createParticleSystem({ scene, generator, building = null, renderer, matrix = null, visibility = null, options = {} }) {
  const root = building?.root || generator?.group || null;
  const qualityName = options.quality || 'mid';
  const total = Math.max(0, Math.floor(options.particleCount || DEFAULT_QUALITY[qualityName] || DEFAULT_QUALITY.mid));
  const seed = Number.isFinite(options.seed) ? options.seed : 20100104;
  const height = Number(building?.height ?? building?.totalHeight ?? generator?.data?.totalHeight ?? 828);
  const baseY = Number(building?.baseY ?? 0);
  const instanceId = options.instanceId || building?.instanceId || generator?.data?.id || 'legacy';
  const bounds = building?.bounds || {
    min: [-80, baseY, -80],
    max: [80, baseY + height, 80]
  };
  const initialGroupVisible = generator?.group?.visible !== false;

  const available = {
    surfaces: !!building?.surfaces || typeof generator?.getSurfaceGeometries === 'function',
    facade: typeof generator?.sampleFacade === 'function',
    fins: !!generator?.getFacadeMeshes?.().fins,
    trim: !!generator?.getFacadeMeshes?.().trim,
    entrances: !!generator?.group?.getObjectByName?.('entrances')
  };
  const weights = DEFAULT_WEIGHTS.slice();
  const mins = DEFAULT_MIN_QUOTAS.slice();
  const caps = DEFAULT_MAX_RATIOS.slice();
  if (!available.facade) { weights[3] = 0; weights[4] = 0; weights[5] = 0; mins[3] = mins[4] = mins[5] = 0; caps[3] = caps[4] = caps[5] = 0; }
  if (!available.fins) { weights[6] = 0; mins[6] = 0; caps[6] = 0; }
  if (!available.trim) { weights[7] = 0; mins[7] = 0; caps[7] = 0; }
  if (!available.entrances) { weights[8] = 0; mins[8] = 0; caps[8] = 0; }
  const counts = options.categories?.weights
    ? allocateCounts(total, options.categories.weights, options.categories.minQuotas || mins, options.categories.maxRatios || caps)
    : allocateCounts(total, weights, mins, caps);

  let maxPointSize = 64;
  if (renderer?.getContext) {
    const range = renderer.getContext().getParameter(renderer.getContext().ALIASED_POINT_SIZE_RANGE);
    if (range && range[1]) maxPointSize = Math.min(64, Math.max(8, range[1]));
  }

  const sink = {
    cursor: 0, capacity: total,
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
  const bytesPerParticle = 3 * 4 * 3 + 4 * 4 + 4; // position/normal/scatter + delay/spin/category/release + id

  const categoryCounts = new Array(CATEGORY_COUNT).fill(0);
  let countsSnapshot = null;
  let sampleMs = 0;
  let state = STATE.INTACT;
  let target = 0;
  let progress = 0;
  let disposed = false;
  let ready = false;
  let preparing = false;
  let debugForceParticles = false;

  const dissolve = createDissolveController({
    scene, generator, building, renderer,
    options: { height, baseY, seed, shadowController: options.shadowController || null }
  });
  const threshold = dissolve.getThresholdDescriptor();
  const matrixEffect = matrix;
  if (matrixEffect && typeof matrixEffect.setDissolveOptions === 'function') {
    matrixEffect.setDissolveOptions({
      height, baseY, seed,
      noiseScale: threshold.noiseScale,
      heightWeight: threshold.heightWeight,
      noiseWeight: threshold.noiseWeight
    });
  }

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
    uHideFacade: { value: 0 },
    uReleaseBaseY: { value: threshold.baseY },
    uReleaseHeight: { value: threshold.height },
    uReleaseNoiseScale: { value: threshold.noiseScale },
    uReleaseHeightWeight: { value: threshold.heightWeight },
    uReleaseNoiseWeight: { value: threshold.noiseWeight },
    uReleaseSeedOffset: { value: threshold.seedOffset },
    // 6B.3.2 专项验证：GPU 权威阈值默认关闭；vertex/fragment 实测仍有 hash-wrap 分歧，未并入正式视觉路径
    uUseGpuRelease: { value: options.useGpuRelease === true ? 1 : 0 }
  };

  let material = null, geometry = null, points = null;

  function relativeFor(obj) {
    if (!building || !root || !obj) return null;
    root.updateWorldMatrix?.(true, false);
    obj.updateWorldMatrix?.(true, false);
    return new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(obj.matrixWorld);
  }

  /** 表面条目可提供 matrixWorld（THREE.Matrix4 或列主序数组）；缺省用建筑 root 的世界矩阵 */
  function matrixForSurface(surface) {
    const raw = surface?.matrixWorld?.elements || surface?.matrixWorld;
    return raw ? new THREE.Matrix4().fromArray(raw) : (root?.matrixWorld || null);
  }

  function fillScatter() {
    for (let i = 0; i < sink.cursor; i++) {
      const idx = sink.id[i] & 0x00ffffff;
      const theta = (idx / 0x00ffffff) * Math.PI * 2;
      const z = (((idx >>> 4) & 0xffff) / 0xffff) * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const o = i * 3;
      sink.scatter[o] = Math.cos(theta) * r;
      sink.scatter[o + 1] = z;
      sink.scatter[o + 2] = Math.sin(theta) * r;
      sink.delay[i] = (idx & 0xffff) / 0xffff;
      sink.spin[i] = ((idx >>> 8) & 0xffff) / 0xffff;
      sink.release[i] = releaseThreshold([sink.position[o], sink.position[o + 1], sink.position[o + 2]], threshold);
    }
  }

  function buildGpuObjects() {
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(sink.position.slice(0, sink.cursor * 3), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(sink.normal.slice(0, sink.cursor * 3), 3));
    geometry.setAttribute('aScatter', new THREE.BufferAttribute(sink.scatter.slice(0, sink.cursor * 3), 3));
    geometry.setAttribute('aDelay', new THREE.BufferAttribute(sink.delay.slice(0, sink.cursor), 1));
    geometry.setAttribute('aSpin', new THREE.BufferAttribute(sink.spin.slice(0, sink.cursor), 1));
    geometry.setAttribute('aCategory', new THREE.BufferAttribute(sink.category.slice(0, sink.cursor), 1));
    geometry.setAttribute('aRelease', new THREE.BufferAttribute(sink.release.slice(0, sink.cursor), 1));
    geometry.setAttribute('aStableId', new THREE.BufferAttribute(sink.id.slice(0, sink.cursor), 1));
    geometry.setDrawRange(0, 0);
    const c = [
      (bounds.min[0] + bounds.max[0]) / 2,
      (bounds.min[1] + bounds.max[1]) / 2,
      (bounds.min[2] + bounds.max[2]) / 2
    ];
    const ext = Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) / 2;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...c), ext + uniforms.uSpread.value + uniforms.uFloatMax.value);

    material = new THREE.ShaderMaterial({
      uniforms, vertexShader: PARTICLE_VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER,
      transparent: true, depthTest: true, depthWrite: false,
      blending: THREE.NormalBlending, name: 'stage4a-particles'
    });
    points = new THREE.Points(geometry, material);
    points.name = 'stage4a-particles';
    points.frustumCulled = false; // GPU 位移会超出静态包围球
    points.visible = false;
    points.matrixAutoUpdate = false;
    scene.add(points);
    ready = true;
  }

  function syncRootMatrix() {
    if (!points) return;
    if (root) points.matrix.copy(root.matrixWorld);
    else points.matrix.identity();
    points.matrixWorldNeedsUpdate = true;
  }

  function settleVisuals() {
    if (!ready || !points || !geometry) return;
    syncRootMatrix();
    const show = progress > 1e-6 || debugForceParticles;
    points.visible = show;
    geometry.setDrawRange(0, show ? sink.cursor : 0);
    const buildingVisible = progress < 1 - 1e-6;
    if (visibility) visibility.setShowVisible(buildingVisible);
    else if (generator?.group) generator.group.visible = buildingVisible;
  }

  function applyTransition(action) {
    if (disposed) return false;
    const t = transitionFor(state, action);
    if (!t) return false;
    state = t.state;
    target = t.target;
    if (t.state === STATE.DISINTEGRATING) dissolve.beginShadowless();
    return true;
  }

  const api = {
    get ready() { return ready; },
    get preparing() { return preparing; },
    get state() { return state; },
    get progress() { return progress; },
    get total() { return total; },
    get instanceId() { return instanceId; },

    prepare() {
      if (disposed || ready || preparing) return;
      preparing = true;
      countsSnapshot = null;
      const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let surfaces = [], meshes = {};
      try {
        surfaces = building?.surfaces || generator?.getSurfaceGeometries?.() || [];
        meshes = generator?.getFacadeMeshes?.() || {};
      } catch (err) {
        console.error('[Stage4A] 采样源读取失败：', err);
        preparing = false;
        settleVisuals();
        return;
      }
      const t0 = Math.round(started);

      const steps = [];
      steps.push(() => {
        const wanted = [counts[CATEGORY.TOWER], counts[CATEGORY.SPIRE], counts[CATEGORY.PODIUM]];
        surfaces.forEach((s, i) => {
          if (!s?.geometry || wanted[i] <= 0) return;
          const rel = relativeFor({ matrixWorld: matrixForSurface(s) });
          categoryCounts[i] += sampleGeometry(s.geometry, rel, wanted[i], seed, i, sink);
        });
      });
      steps.push(() => {
        if (!generator.sampleFacade) return;
        const groups = [
          { cat: CATEGORY.GLASS, styles: [0], n: counts[CATEGORY.GLASS], s: seed },
          { cat: CATEGORY.PODIUM_GLASS, styles: [1], n: counts[CATEGORY.PODIUM_GLASS], s: seed + 101 },
          { cat: CATEGORY.LOUVRE, styles: [2, 3], n: counts[CATEGORY.LOUVRE], s: seed + 202 }
        ];
        for (const g of groups) {
          if (g.n <= 0) continue;
          const facade = generator.sampleFacade(g.n, { styles: g.styles, seed: g.s });
          if (!facade || !facade.count) continue;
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
        if (!available.fins) return;
        categoryCounts[CATEGORY.FIN] += sampleInstanced(meshes.fins, relativeFor(meshes.fins), counts[CATEGORY.FIN], seed, CATEGORY.FIN, sink);
      });
      steps.push(() => {
        if (!available.trim) return;
        categoryCounts[CATEGORY.TRIM] += sampleGeometry(meshes.trim.geometry, relativeFor(meshes.trim), counts[CATEGORY.TRIM], seed, CATEGORY.TRIM, sink);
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
          sampleGeometry(mesh.geometry, relativeFor(mesh), 1, seed + i * 7919, CATEGORY.ENTRANCE, sink);
          categoryCounts[CATEGORY.ENTRANCE] += sink.cursor - before;
        }
      });
      steps.push(() => {
        // 未填满时用第一个表面补齐；无可用几何则保持真实采样数量
        while (sink.cursor < total) {
          const s = surfaces[0];
          if (!s?.geometry) break;
          const rel = relativeFor({ matrixWorld: matrixForSurface(s) });
          const before = sink.cursor;
          sampleGeometry(s.geometry, rel, 1, seed + sink.cursor * 104729, CATEGORY.TOWER, sink);
          categoryCounts[CATEGORY.TOWER] += sink.cursor - before;
          if (sink.cursor === before) break;
        }
        fillScatter();
        buildGpuObjects();
        settleVisuals();
        sampleMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
        countsSnapshot = null;
        preparing = false;
      });

      let i = 0;
      const runNext = () => {
        if (disposed || i >= steps.length) return;
        try { steps[i++](); } catch (err) {
          console.error('[Stage4A] 采样失败：', err);
          preparing = false;
          settleVisuals();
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
      if (progress > 0) uniforms.uFloatTime.value = Math.min(uniforms.uFloatTime.value + d, 20);
      else uniforms.uFloatTime.value = 0;
      if (!ready) return;
      if (Math.abs(progress - target) > 1e-5) {
        const step = Math.min(Math.abs(target - progress), d / 2.2);
        progress += Math.sign(target - progress) * step;
        uniforms.uProgress.value = progress;
        dissolve.setDissolve(progress);
        uniforms.uHideFacade.value = matrixEffect && matrixEffect.active ? 1 : 0;
        if (matrixEffect && matrixEffect.active) matrixEffect.setDissolve(progress);
      }
      state = settleState(state, progress);
      if (state === STATE.INTACT && dissolve.applied) dissolve.reset();
      settleVisuals();
    },

    disintegrate() { return applyTransition(ACTION.DISINTEGRATE); },
    reassemble() { return applyTransition(ACTION.REASSEMBLE); },
    toggle() { return applyTransition(ACTION.TOGGLE); },
    cancel() { return applyTransition(ACTION.CANCEL); },

    setProgress(value) {
      if (disposed || !ready) return;
      progress = Math.max(0, Math.min(1, Number(value) || 0));
      target = progress;
      uniforms.uProgress.value = progress;
      uniforms.uHideFacade.value = matrixEffect && matrixEffect.active ? 1 : 0;
      if (matrixEffect && matrixEffect.active) matrixEffect.setDissolve(progress);
      if (progress > 0) { dissolve.beginShadowless(); dissolve.setDissolve(progress); }
      else { dissolve.reset(); uniforms.uFloatTime.value = 0; }
      state = progress >= 1 - 1e-6 ? STATE.PARTICLES : progress <= 1e-6 ? STATE.INTACT : STATE.DISINTEGRATING;
      settleVisuals();
    },

    getProgress() { return progress; },
    getGlobalId(index) {
      const id = sink.id[index];
      if (id === undefined) return null;
      const { category, index: localIndex } = decodeStableId(id);
      return `${instanceId}:${category}:${localIndex}`;
    },

    setQuality(level) {
      if (disposed) return;
      const presets = { low: { pointSize: 3.5, drift: 8, spread: 180 }, mid: { pointSize: 5, drift: 18, spread: 300 }, high: { pointSize: 7, drift: 26, spread: 420 } };
      const p = presets[level];
      if (!p) return;
      uniforms.uPointSize.value = Math.min(maxPointSize, p.pointSize);
      uniforms.uDrift.value = p.drift;
      uniforms.uSpread.value = p.spread;
      settleVisuals();
    },

    setDebugView(mode) {
      if (disposed || !ready) return;
      const showBuilding = mode === 'building' || mode === 'both';
      debugForceParticles = mode !== 'building';
      if (visibility) visibility.setDebugVisible(showBuilding);
      else if (generator.group) generator.group.visible = showBuilding && progress < 1 - 1e-6;
      if (mode === 'scattered') this.setProgress(1);
      if (mode === 'particles' || mode === 'both') this.setProgress(0);
      settleVisuals();
    },

    setColorByCategory(enabled) { uniforms.uColorByCategory.value = enabled ? 1 : 0; },
    setCategoryFilter(category) { uniforms.uCategoryFilter.value = category == null ? -1 : Math.max(0, Math.min(CATEGORY_COUNT - 1, category)); },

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
        total, prepared: sink.cursor,
        categoryCounts: countsSnapshot || (countsSnapshot = categoryCounts.slice()),
        categoryNames: CATEGORY_NAMES_FROZEN,
        sampleMs: Math.round(sampleMs),
        state, progress: +progress.toFixed(3), ready,
        instanceId, seed, height, baseY, bytesPerParticle, gpuRelease: uniforms.uUseGpuRelease.value === 1,
        cpuBytes: bytesPerParticle * sink.cursor,
        gpuBytes: bytesPerParticle * sink.cursor,
        submittedPoints: points && geometry ? geometry.drawRange.count : 0,
        maxPointSize
      };
    },

    /** 幂等释放；只释放自有资源，不碰建筑 */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (points && points.parent) points.parent.remove(points);
      if (geometry) geometry.dispose();
      if (material) material.dispose();
      dissolve.dispose();
      if (visibility) visibility.setShowVisible(true); // 只释放演出标志，mode/debug 状态保持调用方原值
      else if (generator?.group) generator.group.visible = initialGroupVisible;
      points = null; geometry = null; material = null;
      ready = false; preparing = false;
    }
  };

  return api;
}
