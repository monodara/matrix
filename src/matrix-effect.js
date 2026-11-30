/**
 * src/matrix-effect.js
 * Stage 3：Matrix 表面字符流叠加层
 *
 * 核心原则：
 *  - 借用 Generator 的几何（只读），绝不 dispose 或修改建筑资源；
 *  - 只用 time uniform 驱动动画，不逐帧重建几何/材质/纹理；
 *  - 关闭效果时从场景移除叠加组，Day 外观立即完全恢复。
 */

import * as THREE from 'three';
import { createAtlas } from './matrix-atlas.js';
import { NOISE_GLSL } from './dissolve-material.js';
import { LEGACY_MATRIX_DEFAULTS, resolveMatrixOptions, mappingMode } from './world/matrix-options.js';
import { resolveDissolveOptions } from './world/dissolve-options.js';
import {
  relativeMatrix,
  mat4Identity,
  geometryPointToBuildingLocal,
  geometryNormalToBuildingLocal
} from './world/legacy-adapter.js';

/** 默认参数（与 Stage 3/4/5 完全一致）；全部可通过 setOptions() 覆盖 */
export const MATRIX_DEFAULTS = LEGACY_MATRIX_DEFAULTS;

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vSurfacePos;
  varying vec2 vUv;

  attribute vec3 aSurfacePos;

  void main() {
    vec3 transformed = position;
    vec3 transformedNormal = normal;

    #ifdef USE_INSTANCING
      vec4 ip = instanceMatrix * vec4(position, 1.0);
      transformed = ip.xyz;
      transformedNormal = mat3(instanceMatrix) * normal;
    #endif

    // Building Local：instanceMatrix 之后、modelMatrix 之前
    vLocalPos = transformed;
    vLocalNormal = normalize(transformedNormal);
    // 原始表面坐标（0.25 m 外移前），只用于溶解阈值，避免显示偏移影响释放边界
    #ifdef USE_INSTANCING
      vSurfacePos = (instanceMatrix * vec4(aSurfacePos, 1.0)).xyz;
    #else
      vSurfacePos = aSurfacePos;
    #endif
    vec4 world = modelMatrix * vec4(transformed, 1.0);
    vWorldPos = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * transformedNormal);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uColumnCount;
  uniform float uRowHeight;
  uniform float uTail;
  uniform float uBrightness;
  uniform float uIntensity;
  uniform float uFlicker;
  uniform float uSeed;
  uniform float uSpan;
  uniform float uNormalGate;
  uniform float uDissolve;
  uniform float uTotalHeight;
  uniform float uBaseY;
  uniform float uDissolveHeight;
  uniform float uDissolveBaseY;
  uniform float uDissolveNoiseScale;
  uniform float uDissolveHeightWeight;
  uniform float uDissolveNoiseWeight;
  uniform float uDissolveSeedOffset;
  uniform float uMapping;
  uniform float uPlanarWidth;
  uniform vec3 uColor;
  uniform sampler2D uAtlas;
  uniform vec2 uAtlasGrid;
  uniform float uAtlasCount;

  varying vec3 vWorldPos;
  varying vec3 vNormalW;
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vSurfacePos;
  varying vec2 vUv;

  ${NOISE_GLSL}

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    // 4C：字符随建筑同步溶解；坐标改用 Building Local，建筑平移/旋转后仍贴合
    float localY = vLocalPos.y - uBaseY;
    if (uDissolve > s4b_release_ex(
      vSurfacePos,
      uDissolveBaseY, uDissolveHeight, uDissolveNoiseScale,
      uDissolveHeightWeight, uDissolveNoiseWeight, uDissolveSeedOffset)) discard;
    // 水平面（退台平台、屋面、裙楼顶面）不绘制字符
    if (abs(vLocalNormal.y) > uNormalGate) discard;

    // 默认仍为周向映射（与旧版一致；旧版用世界 XZ，当前 root 为单位变换时数值相同）。
    // uMapping>0.5 为未来专用映射预留：planar 用局部 X，uv 用表面 UV。
    float azimuth = atan(vLocalPos.z, vLocalPos.x) / 6.28318530718 + 0.5;
    if (uMapping > 1.5) azimuth = vUv.x;
    else if (uMapping > 0.5) azimuth = vLocalPos.x / max(0.001, uPlanarWidth) + 0.5;

    float colF = azimuth * uColumnCount;
    float col = floor(colF);
    float inCol = fract(colF);

    // 每列独立的速度、相位、亮度
    float colSeed = hash11(col * 1.37 + uSeed * 0.013);
    float speed = uSpeed * mix(0.55, 1.65, colSeed);
    float phase = hash11(col * 3.11 + uSeed * 0.029) * uSpan;

    // 亮头上下都延伸尾迹（上方更亮），保证每列始终覆盖整栋楼、字符不断档
    float headY = mod(phase - uTime * speed, uSpan);
    float signedDist = localY - headY;
    float dist = abs(signedDist);
    float tailMeters = uTail * uRowHeight;
    if (dist > tailMeters) discard;

    float t = dist / tailMeters;
    // 亮头 → 渐暗尾迹：比指数衰减更平缓，保证尾迹可读但仍有层次
    float glow = exp(-t * 1.6) * (1.0 - 0.5 * t);
    float headGlow = pow(1.0 - t, 12.0);

    // 行坐标带时间项：图案行世界高度 = k*rowHeight - uTime*speed - phase，
    // 与亮头 headY = phase - uTime*speed 同向向下，字符与亮头同步（A1 修复）
    float row = (localY + uTime * speed + phase) / uRowHeight;
    float rowIndex = floor(row);
    float rowFrac = fract(row);

    float glyphIndex = floor(hash21(vec2(col, rowIndex)) * uAtlasCount);
    glyphIndex = clamp(glyphIndex, 0.0, uAtlasCount - 1.0);
    vec2 cell = vec2(mod(glyphIndex, uAtlasGrid.x), floor(glyphIndex / uAtlasGrid.x));
    vec2 atlasUv = (cell + vec2(inCol, 1.0 - rowFrac)) / uAtlasGrid;
    float glyph = texture2D(uAtlas, atlasUv).r;

    float flick = 1.0 - uFlicker * hash21(vec2(col * 0.31 + floor(uTime * 6.0), rowIndex));
    float dirBoost = signedDist > 0.0 ? 1.0 : 0.7; // 上方尾迹更亮，保留流动方向感
    float alpha = glyph * glow * uIntensity * flick * dirBoost;
    if (alpha < 0.004) discard;

    vec3 rgb = uColor * uBrightness * (0.45 + 0.55 * glow);
    rgb = mix(rgb, vec3(1.0), headGlow * 0.55 * glyph);
    gl_FragColor = vec4(rgb, alpha);
  }
`;

/**
 * 复制一份几何并沿顶点法线外移，使字符严格位于建筑表面外侧，
 * 避免与墙体共面导致深度冲突（一部分字符嵌在墙里、一部分在外）。
 * 副本归矩阵模块所有，dispose 时释放；原建筑几何不受影响。
 */
function offsetGeometry(source, distance, buildingMatrix = null, meshMatrix = null, instanceMatrix = null) {
  const geometry = source.clone();
  const pos = geometry.attributes.position;
  const nrm = geometry.attributes.normal;
  if (!pos || !nrm) return geometry;
  // 外移前的原始坐标单独保留，Shader 只用它做溶解阈值
  const surface = new Float32Array(pos.array);
  geometry.setAttribute('aSurfacePos', new THREE.BufferAttribute(surface, 3));
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
    if (buildingMatrix) {
      const p = geometryPointToBuildingLocal([x, y, z], buildingMatrix, meshMatrix, instanceMatrix);
      const n = geometryNormalToBuildingLocal([nx, ny, nz], buildingMatrix, meshMatrix, instanceMatrix);
      [x, y, z] = p;
      [nx, ny, nz] = n;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
    }
    pos.setXYZ(i, x + nx * distance, y + ny * distance, z + nz * distance);
  }
  pos.needsUpdate = true;
  if (buildingMatrix) nrm.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}

function instanceArrays(surface) {
  const raw = surface.instanceMatrices || surface.instanceMatrix;
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((m) => (Array.isArray(m) ? m : Array.from(m)));
  }
  if (raw.length && typeof raw === 'object') {
    const count = raw.length / 16;
    const out = [];
    for (let i = 0; i < count; i++) out.push(Array.from(raw.slice(i * 16, i * 16 + 16)));
    return out;
  }
  return [];
}

/**
 * 创建 Matrix 效果。
 * @param {object} ctx
 * @param {THREE.Scene} ctx.scene 目标场景
 * @param {object} ctx.generator 已 generate 的建筑生成器（兼容旧入口）
 * @param {object} [ctx.building] 可选建筑描述 {root, surfaces, height}；提供时覆盖层挂到 root 并使用 Building Local
 * @param {object} [ctx.options] 覆盖 MATRIX_DEFAULTS 的参数；可注入 atlas / mapping / totalHeight 等
 * @returns {{group: THREE.Group, active: boolean, setActive: Function, update: Function, resize: Function, setOptions: Function, dispose: Function}}
 */
export function createMatrixEffect({ scene, generator, building = null, options = {} }) {
  const cfg = resolveMatrixOptions(options, {
    totalHeight: building?.height ?? building?.totalHeight ?? generator?.data?.totalHeight
  });
  const ownsAtlas = !options.atlas;
  const atlas = options.atlas || createAtlas({ seed: cfg.seed });
  const dissolveCfg = resolveDissolveOptions(options.dissolve || building?.dissolve || {}, {
    height: cfg.totalHeight,
    baseY: cfg.baseY
  });

  const uniforms = {
    uTime: { value: 0 },
    uSpeed: { value: cfg.speed },
    uColumnCount: { value: cfg.columnCount },
    uRowHeight: { value: cfg.rowHeightMeters },
    uTail: { value: cfg.tailLength },
    uBrightness: { value: cfg.brightness },
    uIntensity: { value: cfg.intensity },
    uFlicker: { value: cfg.flicker },
    uSeed: { value: cfg.seed },
    uSpan: { value: cfg.span },
    uNormalGate: { value: cfg.normalGate },
    uDissolve: { value: 0 },
    uTotalHeight: { value: cfg.totalHeight },
    uBaseY: { value: cfg.baseY },
    uDissolveHeight: { value: dissolveCfg.height },
    uDissolveBaseY: { value: dissolveCfg.baseY },
    uDissolveNoiseScale: { value: dissolveCfg.noiseScale },
    uDissolveHeightWeight: { value: dissolveCfg.heightWeight },
    uDissolveNoiseWeight: { value: dissolveCfg.noiseWeight },
    uDissolveSeedOffset: { value: dissolveCfg.seedOffset },
    uMapping: { value: cfg.mappingMode },
    uPlanarWidth: { value: cfg.planarWidth },
    uColor: { value: new THREE.Color(cfg.color) },
    uAtlas: { value: atlas.texture },
    uAtlasGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
    uAtlasCount: { value: atlas.count }
  };

  const baseMaterialParams = {
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  };

  // 三块表面统一使用同一材质（周向坐标由世界 XZ 角度计算，不依赖各表面 uv 语义）
  const material = new THREE.ShaderMaterial({
    ...baseMaterialParams,
    name: 'matrix-overlay'
  });

  const group = new THREE.Group();
  group.name = 'matrix-overlay';
  group.visible = true;

  // 建筑 root 是覆盖层的父节点；旧入口没有 building 时仍挂到 scene，行为与 Stage 3/4/5 一致
  const parent = building?.root || scene;
  if (building?.root && typeof building.root.updateMatrixWorld === 'function') {
    building.root.updateMatrixWorld(true);
  }
  const surfaces = building?.surfaces || generator?.getSurfaceGeometries?.() || [];
  const buildingMatrix = building
    ? (building.root?.matrixWorld?.elements ? Array.from(building.root.matrixWorld.elements) : mat4Identity())
    : (surfaces.some((s) => s?.matrixWorld) ? mat4Identity() : null);
  // 表面条目若未给出 matrixWorld，则它与 building.root 重合（相对矩阵应为单位阵）。
  // 传 null 会让 offsetGeometry 计算 inverse(building.root)，把已摆放建筑上的
  // 字符流错误地移到世界原点。此处显式用 root.matrixWorld 作为 meshMatrix。
  const meshMatrixFallback = building && buildingMatrix
    ? (building.root?.matrixWorld?.elements ? Array.from(building.root.matrixWorld.elements) : null)
    : null;
  const ownedGeometries = [];
  const ownedInstanced = [];
  for (const surface of surfaces) {
    if (!surface?.geometry) continue;
    const meshMatrix = Array.isArray(surface.matrixWorld)
      ? surface.matrixWorld.slice()
      : (surface.matrixWorld?.elements
        ? Array.from(surface.matrixWorld.elements)
        : meshMatrixFallback);
    const instances = instanceArrays(surface);
    const geometry = offsetGeometry(surface.geometry, 0.25, buildingMatrix, meshMatrix, null);
    ownedGeometries.push(geometry);
    if (instances.length) {
      const instanced = new THREE.InstancedMesh(geometry, material, instances.length);
      for (let i = 0; i < instances.length; i++) {
        const m = buildingMatrix ? relativeMatrix(buildingMatrix, meshMatrix, instances[i]) : instances[i];
        instanced.setMatrixAt(i, new THREE.Matrix4().fromArray(m));
      }
      instanced.instanceMatrix.needsUpdate = true;
      instanced.name = `matrix-${surface.name}`;
      group.add(instanced);
      ownedInstanced.push(instanced);
    } else {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `matrix-${surface.name}`;
      group.add(mesh);
    }
  }

  let active = false;
  let disposed = false;

  return {
    group,

    get active() {
      return active;
    },

    /** 激活/关闭叠加层；不重建任何资源 */
    setActive(next) {
      if (disposed || active === !!next) return;
      active = !!next;
      if (active) parent.add(group);
      else parent.remove(group);
    },

    /** 仅用 uniform 推进时间 */
    update(dt) {
      if (!active || disposed) return;
      uniforms.uTime.value += Math.min(Math.max(dt, 0), 0.1);
    },

    /** 相机与投影由 App 管理，这里无需额外处理 */
    resize() {},

    /** 运行时调整参数（未提供的键保持不变） */
    setOptions(patch = {}) {
      if (disposed || !patch) return;
      if (Number.isFinite(patch.speed)) uniforms.uSpeed.value = patch.speed;
      if (Number.isFinite(patch.columnCount)) uniforms.uColumnCount.value = patch.columnCount;
      if (Number.isFinite(patch.rowHeightMeters)) uniforms.uRowHeight.value = patch.rowHeightMeters;
      if (Number.isFinite(patch.tailLength)) uniforms.uTail.value = patch.tailLength;
      if (Number.isFinite(patch.brightness)) uniforms.uBrightness.value = patch.brightness;
      if (Number.isFinite(patch.intensity)) uniforms.uIntensity.value = patch.intensity;
      if (Number.isFinite(patch.flicker)) uniforms.uFlicker.value = patch.flicker;
      if (Number.isFinite(patch.seed)) uniforms.uSeed.value = patch.seed;
      if (Number.isFinite(patch.span)) uniforms.uSpan.value = patch.span;
      if (Number.isFinite(patch.normalGate)) uniforms.uNormalGate.value = patch.normalGate;
      if (Number.isFinite(patch.color)) uniforms.uColor.value.set(patch.color);
      if (Number.isFinite(patch.totalHeight)) uniforms.uTotalHeight.value = patch.totalHeight;
      if (Number.isFinite(patch.baseY)) uniforms.uBaseY.value = patch.baseY;
      if (patch.mapping !== undefined) uniforms.uMapping.value = mappingMode(patch.mapping);
      if (Number.isFinite(patch.planarWidth)) uniforms.uPlanarWidth.value = patch.planarWidth;
    },

    /** 4C：与建筑共用的溶解进度，驱动字符随建筑局部消失 */
    setDissolve(value) {
      if (disposed) return;
      uniforms.uDissolve.value = Math.max(0, Math.min(1, Number(value) || 0));
    },

    /** 6B.3：与建筑/粒子共享同一阈值配置（height/baseY/seed/noise/weights） */
    setDissolveOptions(patch = {}) {
      if (disposed || !patch) return;
      const next = resolveDissolveOptions(patch, {
        height: uniforms.uDissolveHeight.value,
        baseY: uniforms.uDissolveBaseY.value
      });
      uniforms.uDissolveHeight.value = next.height;
      uniforms.uDissolveBaseY.value = next.baseY;
      uniforms.uDissolveNoiseScale.value = next.noiseScale;
      uniforms.uDissolveHeightWeight.value = next.heightWeight;
      uniforms.uDissolveNoiseWeight.value = next.noiseWeight;
      uniforms.uDissolveSeedOffset.value = next.seedOffset;
    },

    /** 幂等释放；只释放模块自有的材质与图集，不碰建筑几何 */
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false; // A4：释放后状态与场景一致
      parent.remove(group);
      group.clear();
      for (const instanced of ownedInstanced) instanced.dispose();
      for (const geometry of ownedGeometries) geometry.dispose();
      material.dispose();
      if (ownsAtlas) atlas.dispose();
    }
  };
}
