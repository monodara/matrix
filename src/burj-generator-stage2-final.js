/**
 * src/burj-generator-stage2-final.js
 * 哈利法塔程序化建筑生成器（第二阶段：玻璃幕墙与金属外立面）
 *
 * 几何方法（第一阶段，保持不变）：
 *  - Y 形平面以“极坐标半径函数 r(θ)”描述：核心筒 + 三个“体育场形”翼楼（矩形 + 半圆端部），
 *    通过 p-范数平滑并集合并，得到圆弧翼端与柔和内角。该形状对中心呈星形，
 *    因此每个楼层截面都可用相同角向采样表示，保证上下环顶点一一对应。
 *  - 每个退台段（tier）在楼层线位置生成截面环，环间连接为外墙四边形。
 *  - 相邻 tier 在退台高度处生成水平平台（环形带），形成螺旋式交错退台。
 *  - 塔冠为三段收缩的小型 Y 截面，尖塔使用 LatheGeometry 旋转体并带检修平台凸缘。
 *
 * 外立面方法（第二阶段新增）：
 *  - 对与主体完全相同的截面环按折线弧长等分为幕墙单元（bay），同一 tier 内单元数固定，
 *    使竖向构件逐层连续对齐；单元角点由主体墙面折线插值得到，严格贴合墙面。
 *  - 玻璃 / 百叶 / 竖向翼片均为单位构件 + InstancedMesh，实例矩阵由上下两环四个角点构造，
 *    包含塔身收分带来的真实内倾。
 *  - 横向楼层接缝带、退台女儿墙合并为单个 BufferGeometry。
 *  - 构件只在 tier 内部生成，不跨越退台平台，避免悬空与穿透。
 */

import * as THREE from 'three';
import { BURJ_PARAMS, createRng } from './config.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 塔身网格的材质分组索引 */
export const SURFACE_GROUP = Object.freeze({ GLASS: 0, MECHANICAL: 1, ROOF: 2 });

/** 幕墙构件样式编号（写入实例属性 aFacade.w，供后续着色器区分） */
export const FACADE_STYLE = Object.freeze({ TOWER_GLASS: 0, PODIUM_GLASS: 1, MECH_LOUVRE: 2, CROWN_LOUVRE: 3 });

/** 递归冻结普通对象，防止嵌套默认值被外部修改后污染所有生成器实例 */
function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

/**
 * 幕墙参数（单位：米）
 * 以下全部为根据建筑外观照片进行的【估算/近似】，不是真实幕墙工程数据。
 */
export const FACADE_DEFAULTS = deepFreeze({
  // 【估算】塔身幕墙单元宽度（实际单元模数未公开精确值，取约 1.55 m）
  bayWidth: 1.55,
  // 【估算】塔冠格栅单元宽度（塔冠外观为密集竖向翼片）
  crownBayWidth: 1.2,
  // 【估算】裙楼玻璃单元宽度与单片玻璃最大高度
  podiumBayWidth: 3.0,
  podiumLiteHeight: 4.0,
  // 玻璃面相对主体墙面的外移量（避免深度冲突，同时保持贴合）
  glassOffset: 0.1,
  // 【估算】楼层横向接缝/横梁带：总高度、内外侧相对墙面的距离
  transomHeight: 0.38,
  transomInner: 0.02,
  transomOuter: 0.22,
  // 【估算】竖向不锈钢翼片：主翼片（隔一根）与次级竖框
  finMajor: { width: 0.13, depth: 0.46 },
  finMinor: { width: 0.07, depth: 0.17 },
  finMajorEvery: 2,
  // 【估算】塔冠深翼片与裙楼竖框
  crownFin: { width: 0.16, depth: 0.85 },
  podiumFin: { width: 0.12, depth: 0.22 },
  // 【估算】机电层通风百叶
  louvreOffset: 0.06,
  louvreDepth: 0.22,
  louvreSlats: 7,
  // 【估算】退台女儿墙：高度、外凸、内收，以及生成所需的最小退台宽度
  parapet: { height: 1.15, outer: 0.18, inner: 0.32, minTerrace: 1.2 },
  // 玻璃板微小倾角扰动（弧度量级），模拟真实幕墙反射的轻微不平整
  panelTiltJitter: 0.0035
});

/* ------------------------------------------------------------------ */
/* 网格累加器：收集顶点属性与分组索引，最终生成单个 BufferGeometry      */
/* ------------------------------------------------------------------ */
class MeshAccumulator {
  constructor(groupCount) {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.colors = [];
    this.floors = [];
    this.groups = Array.from({ length: groupCount }, () => []);
    this.vertexCount = 0;
  }

  addVertex(x, y, z, nx, ny, nz, u, v, r, g, b, floor) {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.colors.push(r, g, b);
    this.floors.push(floor);
    return this.vertexCount++;
  }

  addTriangle(group, a, b, c) {
    this.groups[group].push(a, b, c);
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    // 自定义属性：楼层号（供后续幕墙/LOD/Matrix 着色器使用；-1 塔冠，-2 裙楼）
    geometry.setAttribute('aFloor', new THREE.Float32BufferAttribute(this.floors, 1));

    let total = 0;
    for (const g of this.groups) total += g.length;
    const index = new Uint32Array(total);
    let offset = 0;
    this.groups.forEach((g, gi) => {
      if (g.length === 0) return;
      index.set(g, offset);
      geometry.addGroup(offset, g.length, gi);
      offset += g.length;
    });
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/* ------------------------------------------------------------------ */
/* 实例数据收集器：实例矩阵（列主序）+ 实例颜色 + 实例属性               */
/* ------------------------------------------------------------------ */
class InstanceBuffer {
  constructor() {
    this.m = [];
    this.c = [];
    this.a = [];
    this.count = 0;
  }

  /** X/Y/Z 为基向量（含缩放），O 为原点 */
  push(X, Y, Z, O, r, g, b, a0, a1, a2, a3) {
    this.m.push(X.x, X.y, X.z, 0, Y.x, Y.y, Y.z, 0, Z.x, Z.y, Z.z, 0, O.x, O.y, O.z, 1);
    this.c.push(r, g, b);
    this.a.push(a0, a1, a2, a3);
    this.count++;
  }
}

/* ------------------------------------------------------------------ */
/* Y 形参数化截面                                                      */
/* ------------------------------------------------------------------ */
export class YPlanProfile {
  /**
   * @param {number} radialSegments 角向采样数
   * @param {number[]} wingAnglesRad 各翼楼方向（弧度，x=cos, z=sin）
   * @param {number} smoothing p-范数平滑并集指数
   */
  constructor(radialSegments, wingAnglesRad, smoothing) {
    this.N = radialSegments;
    this.p = smoothing;
    this.cosT = new Float64Array(this.N);
    this.sinT = new Float64Array(this.N);
    for (let j = 0; j < this.N; j++) {
      const t = (j / this.N) * TAU;
      this.cosT[j] = Math.cos(t);
      this.sinT[j] = Math.sin(t);
    }
    this.wingCos = wingAnglesRad.map(Math.cos);
    this.wingSin = wingAnglesRad.map(Math.sin);
  }

  /**
   * 单个翼楼（自中心伸出的矩形 + 半圆端部）在局部角 α 方向上的边界距离
   * @param {number} cosA 射线与翼轴夹角余弦
   * @param {number} sinA 射线与翼轴夹角正弦
   * @param {number} L 中心到翼端距离
   * @param {number} w 翼楼半宽（同时为端部圆弧半径）
   */
  static wingRadius(cosA, sinA, L, w) {
    if (L <= 0 || w <= 0 || cosA <= 0) return 0;
    const s = Math.abs(sinA);
    const c = L - w; // 端部圆心距中心的距离
    if (s > 1e-9 && w * cosA <= c * s) {
      // 射线先与翼楼直线侧墙相交
      return w / s;
    }
    const disc = w * w - c * c * s * s;
    if (disc < 0) return 0;
    return c * cosA + Math.sqrt(disc);
  }

  /**
   * 计算截面半径数组
   * @param {{wingLengths:number[], wingHalfWidth:number, coreRadius:number}} section
   * @param {Float32Array} [out]
   */
  evaluate(section, out = new Float32Array(this.N)) {
    const { wingLengths, wingHalfWidth: w, coreRadius: rc } = section;
    const p = this.p;
    const coreP = Math.pow(rc, p);
    const wc = this.wingCos;
    const ws = this.wingSin;
    for (let j = 0; j < this.N; j++) {
      const ct = this.cosT[j];
      const st = this.sinT[j];
      let sum = coreP;
      for (let i = 0; i < wc.length; i++) {
        const cosA = ct * wc[i] + st * ws[i];
        const sinA = st * wc[i] - ct * ws[i];
        const r = YPlanProfile.wingRadius(cosA, sinA, wingLengths[i], w);
        if (r > 0) sum += Math.pow(r, p);
      }
      out[j] = Math.pow(sum, 1 / p);
    }
    return out;
  }

  /** 由半径数组计算水平外法线（有限差分切线旋转 90°） */
  normals(radii, out = new Float32Array(this.N * 2)) {
    const N = this.N;
    for (let j = 0; j < N; j++) {
      const prev = (j - 1 + N) % N;
      const next = (j + 1) % N;
      const tx = radii[next] * this.cosT[next] - radii[prev] * this.cosT[prev];
      const tz = radii[next] * this.sinT[next] - radii[prev] * this.sinT[prev];
      let nx = tz;
      let nz = -tx;
      const len = Math.hypot(nx, nz) || 1;
      nx /= len;
      nz /= len;
      out[j * 2] = nx;
      out[j * 2 + 1] = nz;
    }
    return out;
  }

  /** 半径数组 → XZ 点序列 */
  toPoints(radii, out = new Float32Array(this.N * 2)) {
    for (let j = 0; j < this.N; j++) {
      out[j * 2] = radii[j] * this.cosT[j];
      out[j * 2 + 1] = radii[j] * this.sinT[j];
    }
    return out;
  }
}

/* ------------------------------------------------------------------ */
/* 程序化纹理（DataTexture，确定性随机）                                */
/* ------------------------------------------------------------------ */
function makeDataTexture(data, w, h, srgb, wrap) {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 生成幕墙程序化纹理：
 *  - panelColor：玻璃单元（铝合金边框 + 深色结构胶缝 + 玻璃面细微噪声）
 *  - panelRoughness：边框粗糙、玻璃光滑（G 通道被 roughnessMap 读取）
 *  - brushed：拉丝不锈钢粗糙度（沿 v 方向的连续条纹）
 */
function createFacadeTextures(seed) {
  const rng = createRng((seed ^ 0xa5a5a5) >>> 0);

  const PW = 64;
  const PH = 128;
  const col = new Uint8Array(PW * PH * 4);
  const rough = new Uint8Array(PW * PH * 4);
  for (let y = 0; y < PH; y++) {
    for (let x = 0; x < PW; x++) {
      const u = (x + 0.5) / PW;
      const v = (y + 0.5) / PH;
      const eu = Math.min(u, 1 - u);
      const ev = Math.min(v, 1 - v);
      const frame = eu < 0.04 || ev < 0.022;
      const gasket = !frame && (eu < 0.055 || ev < 0.032);
      const n = rng();
      let c;
      let r;
      if (frame) {
        c = 150 + n * 10;
        r = 200 + n * 30;
      } else if (gasket) {
        c = 70 + n * 6;
        r = 150;
      } else {
        c = 246 + n * 9;
        r = 40 + n * 14;
      }
      const i = (y * PW + x) * 4;
      const cb = Math.min(255, Math.round(c));
      const rb = Math.min(255, Math.round(r));
      col[i] = cb; col[i + 1] = cb; col[i + 2] = cb; col[i + 3] = 255;
      rough[i] = rb; rough[i + 1] = rb; rough[i + 2] = rb; rough[i + 3] = 255;
    }
  }

  const BW = 128;
  const BH = 32;
  const brushed = new Uint8Array(BW * BH * 4);
  const colNoise = new Float32Array(BW);
  for (let x = 0; x < BW; x++) colNoise[x] = rng();
  // 横向平滑，使条纹有宽窄变化
  const smooth = new Float32Array(BW);
  for (let x = 0; x < BW; x++) {
    smooth[x] = (colNoise[(x - 1 + BW) % BW] + colNoise[x] * 2 + colNoise[(x + 1) % BW]) * 0.25;
  }
  for (let y = 0; y < BH; y++) {
    for (let x = 0; x < BW; x++) {
      const v = 130 + smooth[x] * 70 + rng() * 12;
      const b = Math.min(255, Math.round(v));
      const i = (y * BW + x) * 4;
      brushed[i] = b; brushed[i + 1] = b; brushed[i + 2] = b; brushed[i + 3] = 255;
    }
  }

  return {
    panelColor: makeDataTexture(col, PW, PH, true, THREE.ClampToEdgeWrapping),
    panelRoughness: makeDataTexture(rough, PW, PH, false, THREE.ClampToEdgeWrapping),
    brushed: makeDataTexture(brushed, BW, BH, false, THREE.RepeatWrapping)
  };
}

/* ------------------------------------------------------------------ */
/* 默认材质（基础 PBR + 幕墙材质）                                     */
/* ------------------------------------------------------------------ */
function createDefaultMaterials(seed) {
  const textures = createFacadeTextures(seed);

  const glass = new THREE.MeshPhysicalMaterial({
    name: 'burj-glass',
    color: 0x9fb3c6,
    metalness: 0.92,
    roughness: 0.14,
    clearcoat: 0.5,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.25,
    vertexColors: true
  });
  const mechanical = new THREE.MeshStandardMaterial({
    name: 'burj-mechanical-band',
    color: 0x5d6873,
    metalness: 0.75,
    roughness: 0.42,
    vertexColors: true
  });
  const roof = new THREE.MeshStandardMaterial({
    name: 'burj-terrace',
    color: 0xa7adb2,
    metalness: 0.35,
    roughness: 0.62,
    vertexColors: true
  });
  const steel = new THREE.MeshStandardMaterial({
    name: 'burj-spire-steel',
    color: 0xd5dade,
    metalness: 1.0,
    roughness: 0.24
  });
  const podiumGlass = new THREE.MeshPhysicalMaterial({
    name: 'podium-glass',
    color: 0x7d8fa0,
    metalness: 0.85,
    roughness: 0.18,
    clearcoat: 0.4,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.1,
    vertexColors: true
  });
  const stone = new THREE.MeshStandardMaterial({
    name: 'podium-stone',
    color: 0xcfc6b8,
    metalness: 0.0,
    roughness: 0.8,
    vertexColors: true
  });
  const canopy = new THREE.MeshStandardMaterial({
    name: 'entrance-canopy',
    color: 0xbfc6cc,
    metalness: 0.9,
    roughness: 0.3,
    side: THREE.DoubleSide
  });

  // 第二阶段：蓝灰色高反射镀膜玻璃
  // 说明：真实镀膜玻璃为电介质，此处以较高 metalness 近似镀膜层的强镜面反射与色调；
  // roughness × roughnessMap(G) ≈ 玻璃面 0.05、边框 0.3
  const facadeGlass = new THREE.MeshPhysicalMaterial({
    name: 'facade-glass',
    color: 0x8ea4b8,
    map: textures.panelColor,
    roughnessMap: textures.panelRoughness,
    metalness: 0.88,
    roughness: 0.32,
    reflectivity: 0.72,
    clearcoat: 0.6,
    clearcoatRoughness: 0.04,
    specularIntensity: 1.0,
    specularColor: 0xdde9f5,
    envMapIntensity: 1.35,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2
  });
  // 第二阶段：拉丝不锈钢竖向翼片、横梁、女儿墙
  const facadeMetal = new THREE.MeshStandardMaterial({
    name: 'facade-stainless',
    color: 0xc3cad0,
    roughnessMap: textures.brushed,
    metalness: 1.0,
    roughness: 0.52,
    envMapIntensity: 1.15,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2
  });
  // 第二阶段：机电层与塔冠百叶
  const facadeLouvre = new THREE.MeshStandardMaterial({
    name: 'facade-louvre',
    color: 0x6f7880,
    roughnessMap: textures.brushed,
    metalness: 0.82,
    roughness: 0.62,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2
  });

  return {
    materials: { glass, mechanical, roof, steel, podiumGlass, stone, canopy, facadeGlass, facadeMetal, facadeLouvre },
    textures: [textures.panelColor, textures.panelRoughness, textures.brushed]
  };
}

/* ------------------------------------------------------------------ */
/* 幕墙单位构件几何                                                    */
/* ------------------------------------------------------------------ */

/** 单位玻璃板：x ∈ [-0.5, 0.5]，y ∈ [0, 1]，法线 +Z */
function createGlassPanelGeometry() {
  const g = new THREE.PlaneGeometry(1, 1, 1, 1);
  g.translate(0, 0.5, 0);
  return g;
}

/**
 * 单位竖向翼片：截面为带倒角的鼻形（x ∈ [-0.5,0.5]，z ∈ [0,1]），沿 y ∈ [0,1] 拉伸，含顶面
 * 背面（z = 0）嵌入墙体，不生成
 */
function createFinGeometry() {
  const prof = [
    [-0.5, 0],
    [-0.5, 0.7],
    [-0.24, 1],
    [0.24, 1],
    [0.5, 0.7],
    [0.5, 0]
  ];
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let total = 0;
  for (let e = 0; e < prof.length - 1; e++) {
    total += Math.hypot(prof[e + 1][0] - prof[e][0], prof[e + 1][1] - prof[e][1]);
  }
  let acc = 0;
  let vc = 0;
  for (let e = 0; e < prof.length - 1; e++) {
    const a = prof[e];
    const b = prof[e + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    const nx = -dz / len;
    const nz = dx / len;
    const u0 = acc / total;
    acc += len;
    const u1 = acc / total;
    positions.push(a[0], 0, a[1], b[0], 0, b[1], b[0], 1, b[1], a[0], 1, a[1]);
    for (let k = 0; k < 4; k++) normals.push(nx, 0, nz);
    uvs.push(u0, 0, u1, 0, u1, 1, u0, 1);
    indices.push(vc, vc + 1, vc + 2, vc, vc + 2, vc + 3);
    vc += 4;
  }
  // 顶面（凸多边形扇形三角化，法线 +Y）
  const capBase = vc;
  for (const pt of prof) {
    positions.push(pt[0], 1, pt[1]);
    normals.push(0, 1, 0);
    uvs.push(pt[0] + 0.5, pt[1]);
    vc++;
  }
  for (let k = 1; k < prof.length - 1; k++) indices.push(capBase, capBase + k, capBase + k + 1);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  return g;
}

/** 单位百叶：多片外低内高的倾斜叶片（双面材质渲染） */
function createLouvreGeometry(slats) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vc = 0;
  for (let s = 0; s < slats; s++) {
    const yc = (s + 0.5) / slats;
    const hh = 0.36 / slats;
    positions.push(-0.5, yc - hh, 1, 0.5, yc - hh, 1, 0.5, yc + hh, 0, -0.5, yc + hh, 0);
    const len = Math.hypot(1, 2 * hh);
    const ny = 1 / len;
    const nz = (2 * hh) / len;
    for (let k = 0; k < 4; k++) normals.push(0, ny, nz);
    uvs.push(0, yc - hh, 1, yc - hh, 1, yc + hh, 0, yc + hh);
    indices.push(vc, vc + 1, vc + 2, vc, vc + 2, vc + 3);
    vc += 4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  return g;
}

// 幕墙构建用临时向量（模块级复用，避免大量分配）
const _A = new THREE.Vector3();
const _B = new THREE.Vector3();
const _C = new THREE.Vector3();
const _D = new THREE.Vector3();
const _mb = new THREE.Vector3();
const _mt = new THREE.Vector3();
const _X = new THREE.Vector3();
const _Y = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _O = new THREE.Vector3();
const _Xp = new THREE.Vector3();
const _Yp = new THREE.Vector3();
const _Zp = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tint = [1, 1, 1];

/* ------------------------------------------------------------------ */
/* 哈利法塔生成器                                                      */
/* ------------------------------------------------------------------ */
export class BurjKhalifaGenerator {
  static id = 'burj-khalifa';
  static displayName = 'Burj Khalifa · 哈利法塔';

  /**
   * @param {object} [options]
   * @param {object} [options.params]  建筑参数（默认 BURJ_PARAMS）
   * @param {number} [options.seed]    确定性随机种子
   * @param {number} [options.radialSegments] 截面角向采样数
   * @param {object} [options.materials] 外部材质集合（提供的材质由外部负责释放；缺失的键由生成器补全并释放）
   * @param {object} [options.facade] 幕墙参数覆盖（浅合并 FACADE_DEFAULTS）
   * @param {number} [options.facadeDetail] 楼层细节密度（0.35–2，越大幕墙单元越密）
   */
  constructor(options = {}) {
    this.params = options.params || BURJ_PARAMS;
    this.seed = (options.seed ?? 828) >>> 0;
    this.radialSegments = Math.max(96, Math.round(options.radialSegments ?? 360));
    this.materials = options.materials || null;
    this._ownsMaterials = !options.materials;
    this._externalMaterials = options.materials || null;
    this._ownedMaterialKeys = new Set();
    this._textures = [];

    this.facade = { ...FACADE_DEFAULTS, ...(this.params.facade || {}), ...(options.facade || {}) };
    const detailDefault = this.radialSegments < 300 ? 0.75 : 1.0;
    this.facadeDetail = Math.min(2, Math.max(0.35, options.facadeDetail ?? detailDefault));

    const p = this.params;
    this.bodyTopY = p.floorCount * p.floorHeight;
    // 翼楼方向按递减角度排列：俯视（-Z 为上）时依次为逆时针
    this.wingAngles = Array.from(
      { length: p.wingCount },
      (_, i) => (p.planOrientationDeg - i * p.wingSpacingDeg) * DEG
    );
    this._mechanicalFloors = new Set();
    for (const [a, b] of p.mechanicalFloors) {
      for (let f = a; f <= b; f++) this._mechanicalFloors.add(f);
    }

    this.group = null;
    this.data = null;
    this.profile = null;
    this._geometries = [];
    this._ringCache = null;      // 构建阶段的截面环缓存（仅 generate 期间使用）
    this._surfaceCache = null;   // sampleSurface 的三角形面积表缓存（按需构建）
    this._facadeSource = null;
    this._facadeSampleCache = null;
    this._facadeMeshes = null;
    this._facadeRng = null;
    this._floorNoise = null;
  }

  /** 生成完整建筑，返回 THREE.Group */
  generate() {
    this.dispose();
    this._ensureMaterials();
    const p = this.params;
    const rng = createRng(this.seed);
    this.profile = new YPlanProfile(this.radialSegments, this.wingAngles, p.profileSmoothing);

    const setbacks = this._computeSetbackSchedule();
    const tiers = this._computeTiers(setbacks);

    const towerAcc = new MeshAccumulator(3);
    this._buildTower(towerAcc, tiers, rng);
    const towerGeometry = towerAcc.build();
    const spireGeometry = this._buildSpireGeometry();
    const podiumGeometry = this._buildPodiumGeometry();
    this._geometries.push(towerGeometry, spireGeometry, podiumGeometry);

    const m = this.materials;
    const group = new THREE.Group();
    group.name = 'BurjKhalifa';

    const tower = new THREE.Mesh(towerGeometry, [m.glass, m.mechanical, m.roof]);
    tower.name = 'tower';
    tower.castShadow = true;
    tower.receiveShadow = true;

    const spire = new THREE.Mesh(spireGeometry, m.steel);
    spire.name = 'spire';
    spire.castShadow = true;
    spire.receiveShadow = true;

    const podium = new THREE.Mesh(podiumGeometry, [m.podiumGlass, m.stone, m.roof]);
    podium.name = 'podium';
    podium.castShadow = true;
    podium.receiveShadow = true;

    const entrances = this._buildEntrances();

    // 第二阶段：外立面（玻璃幕墙、竖向翼片、横向接缝、百叶、女儿墙）
    const facade = this._buildFacade(tiers);

    group.add(podium, tower, spire, entrances, facade.group);
    this.group = group;

    const measuredHeight = spireGeometry.boundingBox.max.y;
    if (Math.abs(measuredHeight - p.totalHeight) > 0.01) {
      console.warn(`[BurjKhalifaGenerator] 高度偏差：${measuredHeight} m（目标 ${p.totalHeight} m）`);
    }

    const floorLevels = new Float32Array(p.floorCount + 1);
    for (let f = 0; f <= p.floorCount; f++) floorLevels[f] = f * p.floorHeight;

    this.data = {
      id: BurjKhalifaGenerator.id,
      totalHeight: p.totalHeight,
      measuredHeight,
      bodyTopY: this.bodyTopY,
      floorLevels,
      wingAnglesRad: this.wingAngles.slice(),
      radialSegments: this.radialSegments,
      setbacks,
      tiers: tiers.map((t) => ({
        index: t.index,
        kind: t.kind,
        y0: t.y0,
        y1: t.y1,
        floor0: t.floor0,
        floor1: t.floor1,
        wingLengths: t.wingLengths.slice(),
        halfWidth0: t.halfWidth0,
        halfWidth1: t.halfWidth1,
        core0: t.core0,
        core1: t.core1,
        ringYs: t.ringYs.slice()
      })),
      _tiersInternal: tiers,
      surfaces: [
        { name: 'tower', geometry: towerGeometry },
        { name: 'spire', geometry: spireGeometry },
        { name: 'podium', geometry: podiumGeometry }
      ],
      facade: facade.info
    };
    return group;
  }

  /** 合并外部材质与默认材质；缺失键由生成器创建并负责释放 */
  _ensureMaterials() {
    const { materials: defaults, textures } = createDefaultMaterials(this.seed);
    const merged = Object.assign({}, this._externalMaterials || {});
    this._ownedMaterialKeys.clear();
    for (const key of Object.keys(defaults)) {
      if (!merged[key]) {
        merged[key] = defaults[key];
        this._ownedMaterialKeys.add(key);
      } else {
        defaults[key].dispose();
      }
    }
    this._textures = textures;
    this.materials = merged;
    this._ownsMaterials = this._ownedMaterialKeys.size > 0;
  }

  /* ---------------------------- 退台与分段 ---------------------------- */

  _computeSetbackSchedule() {
    const p = this.params;
    const s = p.setbacks;
    const out = [];
    let last = -1;
    for (let k = 0; k < s.count; k++) {
      const t = s.count > 1 ? k / (s.count - 1) : 0;
      let f = Math.round(s.firstFloor + (s.lastFloor - s.firstFloor) * Math.pow(t, s.distributionExponent));
      if (f <= last) f = last + 1;
      f = Math.min(f, p.floorCount - 1);
      out.push({ index: k, floor: f, y: f * p.floorHeight, wing: s.order[k % s.order.length] });
      last = f;
    }
    // 每翼退台次数与每次退缩量
    const counts = new Array(p.wingCount).fill(0);
    for (const e of out) counts[e.wing]++;
    const L = new Array(p.wingCount).fill(p.base.wingLength);
    for (const e of out) {
      const dL = (p.base.wingLength - s.minWingLength) / counts[e.wing];
      e.lengthBefore = L[e.wing];
      L[e.wing] = Math.max(s.minWingLength, L[e.wing] - dL);
      e.lengthAfter = L[e.wing];
    }
    return out;
  }

  _bodyTaper(y) {
    const p = this.params;
    const t = Math.pow(clamp01(y / this.bodyTopY), p.taperExponent);
    return {
      w: lerp(p.base.wingHalfWidth, p.top.wingHalfWidth, t),
      rc: lerp(p.base.coreRadius, p.top.coreRadius, t)
    };
  }

  _computeTiers(setbacks) {
    const p = this.params;
    const FH = p.floorHeight;
    const tiers = [];
    const L = new Array(p.wingCount).fill(p.base.wingLength);

    const makeBody = (f0, f1, lengths) => {
      const ringYs = [];
      const ringFloors = [];
      for (let f = f0; f <= f1; f++) {
        ringYs.push(f * FH);
        ringFloors.push(f);
      }
      const a = this._bodyTaper(f0 * FH);
      const b = this._bodyTaper(f1 * FH);
      return {
        index: tiers.length,
        kind: 'body',
        y0: f0 * FH,
        y1: f1 * FH,
        floor0: f0,
        floor1: f1,
        wingLengths: lengths,
        halfWidth0: a.w,
        halfWidth1: b.w,
        core0: a.rc,
        core1: b.rc,
        ringYs,
        ringFloors
      };
    };

    let start = 0;
    for (const s of setbacks) {
      if (s.floor > start) tiers.push(makeBody(start, s.floor, L.slice()));
      L[s.wing] = s.lengthAfter;
      start = s.floor;
    }
    tiers.push(makeBody(start, p.floorCount, L.slice()));

    let y = this.bodyTopY;
    for (const c of p.crown) {
      const n = Math.max(1, Math.round(c.height / FH));
      const ringYs = [];
      const ringFloors = [];
      for (let k = 0; k <= n; k++) {
        ringYs.push(y + (c.height * k) / n);
        ringFloors.push(-1);
      }
      tiers.push({
        index: tiers.length,
        kind: 'crown',
        y0: y,
        y1: y + c.height,
        floor0: -1,
        floor1: -1,
        wingLengths: c.wingLengths.slice(),
        halfWidth0: c.halfWidth[0],
        halfWidth1: c.halfWidth[1],
        core0: c.coreRadius[0],
        core1: c.coreRadius[1],
        ringYs,
        ringFloors
      });
      y += c.height;
    }
    return tiers;
  }

  _sectionAt(tier, y) {
    if (tier.kind === 'body') {
      const { w, rc } = this._bodyTaper(y);
      return { wingLengths: tier.wingLengths, wingHalfWidth: w, coreRadius: rc };
    }
    const t = tier.y1 > tier.y0 ? clamp01((y - tier.y0) / (tier.y1 - tier.y0)) : 0;
    return {
      wingLengths: tier.wingLengths,
      wingHalfWidth: lerp(tier.halfWidth0, tier.halfWidth1, t),
      coreRadius: lerp(tier.core0, tier.core1, t)
    };
  }

  /*
   * 说明（缺失信息）：
   *  - 已提供代码中未出现 config.js 的完整内容，BURJ_PARAMS 中是否存在尖塔 / 裙楼 / 入口的尺寸字段无法确定。
   *    因此尖塔、裙楼、入口雨棚的尺寸不读取任何未在已有代码中出现过的 params 字段，
   *    而是使用文件末尾 SPIRE_ESTIMATE / PODIUM_ESTIMATE / ENTRANCE_ESTIMATE 中标注为【估算】的常量，
   *    并尽量由已知参数（p.totalHeight、p.crown、p.base 等）推导。
   *  - 已有代码未给出 sampleFacade / getFacadeInfo / getFacadeMeshes / setFacadeVisible / getStats 的签名约定，
   *    以下签名为本实现自行定义，并在 JSDoc 中写明。
   */

  /* ---------------------------- 截面环 ---------------------------- */

  /** 计算 tier 在高度 y 处的截面环（半径、XZ 点、水平外法线） */
  _ringAt(tier, y) {
    const sec = this._sectionAt(tier, y);
    const radii = this.profile.evaluate(sec);
    return {
      y,
      radii,
      pts: this.profile.toPoints(radii),
      nrm: this.profile.normals(radii)
    };
  }

  /* ---------------------------- 塔身 ---------------------------- */

  _buildTower(acc, tiers, rng) {
    const p = this.params;
    const N = this.profile.N;

    this._floorNoise = new Float32Array(p.floorCount + 1);
    for (let f = 0; f <= p.floorCount; f++) this._floorNoise[f] = rng();

    this._ringCache = tiers.map((t) => t.ringYs.map((y) => this._ringAt(t, y)));
    this._baseWingLengths = tiers[0].wingLengths.slice();

    // 1) 外墙：逐楼层带
    tiers.forEach((tier, ti) => {
      const rings = this._ringCache[ti];
      const isCrown = tier.kind === 'crown';
      for (let k = 0; k < rings.length - 1; k++) {
        const r0 = rings[k];
        const r1 = rings[k + 1];
        const h = r1.y - r0.y;
        if (h <= 1e-6) continue;
        const floor = isCrown ? -1 : tier.ringFloors[k];
        let group;
        let shade;
        if (isCrown) {
          group = SURFACE_GROUP.MECHANICAL;
          shade = 0.9;
        } else if (this._mechanicalFloors.has(floor)) {
          group = SURFACE_GROUP.MECHANICAL;
          shade = 1.0;
        } else {
          group = SURFACE_GROUP.GLASS;
          shade = 0.94 + 0.06 * this._floorNoise[floor];
        }

        const base = acc.vertexCount;
        for (let i = 0; i <= N; i++) {
          const j = i % N;
          const x0 = r0.pts[j * 2];
          const z0 = r0.pts[j * 2 + 1];
          const x1 = r1.pts[j * 2];
          const z1 = r1.pts[j * 2 + 1];
          let hx = r0.nrm[j * 2] + r1.nrm[j * 2];
          let hz = r0.nrm[j * 2 + 1] + r1.nrm[j * 2 + 1];
          const hl = Math.hypot(hx, hz) || 1;
          hx /= hl;
          hz /= hl;
          // 收分导致的墙面内倾：顶部沿法线内缩量 / 层高 → 法线 y 分量
          const recess = hx * (x0 - x1) + hz * (z0 - z1);
          let nx = hx;
          let ny = recess / h;
          let nz = hz;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl;
          ny /= nl;
          nz /= nl;
          const u = i / N;
          acc.addVertex(x0, r0.y, z0, nx, ny, nz, u, r0.y / p.floorHeight, shade, shade, shade, floor);
          acc.addVertex(x1, r1.y, z1, nx, ny, nz, u, r1.y / p.floorHeight, shade, shade, shade, floor);
        }
        for (let i = 0; i < N; i++) {
          const a = base + i * 2;
          addOrientedQuad(acc, group, a, a + 2, a + 3, a + 1);
        }
      }
    });

    // 2) 退台平台：相邻 tier 交界处的环形带
    for (let ti = 0; ti < tiers.length - 1; ti++) {
      const lowerRings = this._ringCache[ti];
      const lower = lowerRings[lowerRings.length - 1];
      const upper = this._ringCache[ti + 1][0];
      if (Math.abs(lower.y - upper.y) > 1e-3) continue;
      const y = lower.y;
      const floor = tiers[ti].kind === 'body' ? tiers[ti].floor1 : -1;
      for (let j = 0; j < N; j++) {
        const j1 = (j + 1) % N;
        const s = lower.radii[j] + lower.radii[j1] - (upper.radii[j] + upper.radii[j1]);
        if (Math.abs(s) < 1e-4) continue;
        const ny = s > 0 ? 1 : -1;
        const shade = 0.95 + 0.05 * rng();
        const lx0 = lower.pts[j * 2];
        const lz0 = lower.pts[j * 2 + 1];
        const lx1 = lower.pts[j1 * 2];
        const lz1 = lower.pts[j1 * 2 + 1];
        const ux1 = upper.pts[j1 * 2];
        const uz1 = upper.pts[j1 * 2 + 1];
        const ux0 = upper.pts[j * 2];
        const uz0 = upper.pts[j * 2 + 1];
        const a = acc.addVertex(lx0, y, lz0, 0, ny, 0, lx0 * 0.1, lz0 * 0.1, shade, shade, shade, floor);
        acc.addVertex(lx1, y, lz1, 0, ny, 0, lx1 * 0.1, lz1 * 0.1, shade, shade, shade, floor);
        acc.addVertex(ux1, y, uz1, 0, ny, 0, ux1 * 0.1, uz1 * 0.1, shade, shade, shade, floor);
        acc.addVertex(ux0, y, uz0, 0, ny, 0, ux0 * 0.1, uz0 * 0.1, shade, shade, shade, floor);
        addOrientedQuad(acc, SURFACE_GROUP.ROOF, a, a + 1, a + 2, a + 3);
      }
    }

    // 3) 塔冠顶盖（尖塔底座落在此面上）
    const lastRings = this._ringCache[tiers.length - 1];
    const top = lastRings[lastRings.length - 1];
    const center = acc.addVertex(0, top.y, 0, 0, 1, 0, 0, 0, 1, 1, 1, -1);
    const capBase = acc.vertexCount;
    for (let j = 0; j < N; j++) {
      const x = top.pts[j * 2];
      const z = top.pts[j * 2 + 1];
      acc.addVertex(x, top.y, z, 0, 1, 0, x * 0.1, z * 0.1, 1, 1, 1, -1);
    }
    for (let j = 0; j < N; j++) {
      addOrientedTriangle(acc, SURFACE_GROUP.ROOF, center, capBase + j, capBase + ((j + 1) % N));
    }
  }

  /* ---------------------------- 尖塔 ---------------------------- */

  _buildSpireGeometry() {
    const p = this.params;
    const S = SPIRE_ESTIMATE;
    let base = this.bodyTopY;
    for (const c of p.crown) base += c.height;
    const H = p.totalHeight - base;
    if (H <= 1) {
      console.warn(`[BurjKhalifaGenerator] 尖塔可用高度不足：${H} m`);
    }
    const Hs = Math.max(1, H);

    const lastCrown = p.crown.length ? p.crown[p.crown.length - 1] : null;
    const refRadius = lastCrown ? lastCrown.coreRadius[1] : p.top.coreRadius;
    const r0 = Math.max(S.minBaseRadius, refRadius * S.baseRadiusFactor);
    const R = (t) => Math.max(S.tipRadius, r0 * Math.pow(Math.max(0, 1 - t), S.taperExponent));
    const tTip = clamp01(1 - S.tipLength / Hs);

    const pts = [new THREE.Vector2(0, base), new THREE.Vector2(r0, base)];
    const flanges = S.flangeAt.filter((f) => f > 0 && f < tTip).sort((a, b) => a - b);
    const tw = S.flangeThickness / Hs;
    let fi = 0;
    let skipUntil = -1;
    for (let i = 1; i <= S.steps; i++) {
      const t = (i / S.steps) * tTip;
      while (fi < flanges.length && flanges[fi] <= t) {
        const tf = flanges[fi];
        const yf = base + tf * Hs;
        const rf = R(tf);
        const ext = Math.max(S.flangeMinExtension, rf * S.flangeExtensionFactor);
        pts.push(
          new THREE.Vector2(rf, yf),
          new THREE.Vector2(rf + ext, yf),
          new THREE.Vector2(rf + ext, yf + S.flangeThickness),
          new THREE.Vector2(R(tf + tw), yf + S.flangeThickness)
        );
        skipUntil = tf + tw;
        fi++;
      }
      if (t <= skipUntil) continue;
      pts.push(new THREE.Vector2(R(t), base + t * Hs));
    }
    pts.push(new THREE.Vector2(0, p.totalHeight));

    const g = new THREE.LatheGeometry(pts, S.radialSegments);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }

  /* ---------------------------- 裙楼 ---------------------------- */

  _buildPodiumGeometry() {
    const p = this.params;
    const E = PODIUM_ESTIMATE;
    const N = this.profile.N;
    const acc = new MeshAccumulator(3);

    const lengths = this._baseWingLengths || new Array(p.wingCount).fill(p.base.wingLength);
    const t0 = this._bodyTaper(0);
    const baseRadii = this.profile.evaluate({ wingLengths: lengths, wingHalfWidth: t0.w, coreRadius: t0.rc });
    const H = E.height;
    const tH = this._bodyTaper(H);
    const innerRadii = this.profile.evaluate({ wingLengths: lengths, wingHalfWidth: tH.w, coreRadius: tH.rc });

    const outerRadii = new Float32Array(N);
    for (let j = 0; j < N; j++) outerRadii[j] = baseRadii[j] + E.outerOffset;
    const outerPts = this.profile.toPoints(outerRadii);
    const outerNrm = this.profile.normals(outerRadii);
    const innerPts = this.profile.toPoints(innerRadii);
    const perim = ringPerimeter({ pts: outerPts });
    const uS = perim / N / 4;

    const wall = (y0, y1, group, shade) =>
      emitBand(
        acc,
        group,
        N,
        true,
        (i, side, out) => {
          out[0] = outerPts[i * 2];
          out[1] = side ? y1 : y0;
          out[2] = outerPts[i * 2 + 1];
        },
        (i, out) => {
          out[0] = outerNrm[i * 2];
          out[1] = 0;
          out[2] = outerNrm[i * 2 + 1];
        },
        -2,
        uS,
        shade
      );

    const yGlass0 = E.plinth;
    const yGlass1 = H - E.coping;
    wall(0, yGlass0, SURFACE_GROUP.MECHANICAL, 1.0); // 石材基座（材质组 1 → stone）
    wall(yGlass0, yGlass1, SURFACE_GROUP.GLASS, 1.0); // 玻璃墙
    wall(yGlass1, H, SURFACE_GROUP.MECHANICAL, 0.96); // 压顶

    // 屋面：外轮廓 → 塔身墙面
    emitBand(
      acc,
      SURFACE_GROUP.ROOF,
      N,
      true,
      (i, side, out) => {
        const src = side ? outerPts : innerPts;
        out[0] = src[i * 2];
        out[1] = H;
        out[2] = src[i * 2 + 1];
      },
      (i, out) => {
        out[0] = 0;
        out[1] = 1;
        out[2] = 0;
      },
      -2,
      uS,
      1.0
    );

    this._podiumRing = {
      y0: yGlass0,
      y1: yGlass1,
      height: H,
      pts: outerPts,
      nrm: outerNrm,
      radii: outerRadii
    };
    return acc.build();
  }

  /* ---------------------------- 入口雨棚 ---------------------------- */

  _buildEntrances() {
    const group = new THREE.Group();
    group.name = 'entrances';
    const ring = this._podiumRing;
    if (!ring) return group;
    const E = ENTRANCE_ESTIMATE;
    const m = this.materials;
    const N = this.profile.N;

    const canopyGeo = new THREE.BoxGeometry(E.width, E.thickness, E.depth);
    const columnGeo = new THREE.CylinderGeometry(E.columnRadius, E.columnRadius, E.height, 12);
    this._geometries.push(canopyGeo, columnGeo);

    this.wingAngles.forEach((a, i) => {
      const an = ((a % TAU) + TAU) % TAU;
      const j = Math.round((an / TAU) * N) % N;
      const r = ring.radii[j];
      const dx = Math.cos(a);
      const dz = Math.sin(a);

      const e = new THREE.Group();
      e.name = `entrance-${i}`;
      e.position.set(dx * r, 0, dz * r);
      e.rotation.y = Math.atan2(dx, dz); // 局部 +Z 指向翼端外侧

      const canopy = new THREE.Mesh(canopyGeo, m.canopy);
      canopy.position.set(0, E.height + E.thickness * 0.5, E.depth * 0.5 - E.embed);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      e.add(canopy);

      for (const sx of [-1, 1]) {
        const col = new THREE.Mesh(columnGeo, m.steel);
        col.position.set(sx * (E.width * 0.5 - E.columnInset), E.height * 0.5, E.depth - E.embed - E.columnInset);
        col.castShadow = true;
        col.receiveShadow = true;
        e.add(col);
      }
      group.add(e);
    });
    return group;
  }

  /* ---------------------------- 幕墙 ---------------------------- */

  /**
   * 将截面环按折线弧长等分为 nb 个单元，返回分界点、插值法线，
   * 以及每个单元内墙面相对弦线的最大外凸量（bulge），用于保证平板构件不陷入墙面。
   */
  _divideRing(ring, nb) {
    const pts = ring.pts;
    const nrm = ring.nrm;
    const N = pts.length / 2;
    const cum = new Float64Array(N + 1);
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      cum[j + 1] = cum[j] + Math.hypot(pts[j1 * 2] - pts[j * 2], pts[j1 * 2 + 1] - pts[j * 2 + 1]);
    }
    const total = cum[N];
    const out = {
      count: nb,
      perimeter: total,
      x: new Float32Array(nb),
      z: new Float32Array(nb),
      nx: new Float32Array(nb),
      nz: new Float32Array(nb),
      bulge: new Float32Array(nb)
    };
    const seg = new Int32Array(nb);
    let j = 0;
    for (let b = 0; b < nb; b++) {
      const s = (total * b) / nb;
      while (j < N - 1 && cum[j + 1] < s) j++;
      const len = cum[j + 1] - cum[j];
      const t = len > 0 ? (s - cum[j]) / len : 0;
      const j1 = (j + 1) % N;
      out.x[b] = lerp(pts[j * 2], pts[j1 * 2], t);
      out.z[b] = lerp(pts[j * 2 + 1], pts[j1 * 2 + 1], t);
      let nx = lerp(nrm[j * 2], nrm[j1 * 2], t);
      let nz = lerp(nrm[j * 2 + 1], nrm[j1 * 2 + 1], t);
      const nl = Math.hypot(nx, nz) || 1;
      nx /= nl;
      nz /= nl;
      out.nx[b] = nx;
      out.nz[b] = nz;
      seg[b] = j;
    }
    for (let b = 0; b < nb; b++) {
      const b1 = (b + 1) % nb;
      let mx = out.nx[b] + out.nx[b1];
      let mz = out.nz[b] + out.nz[b1];
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml;
      mz /= ml;
      const end = b === nb - 1 ? N : seg[b + 1];
      let maxD = 0;
      for (let k = seg[b] + 1; k <= end; k++) {
        const kk = k % N;
        const d = (pts[kk * 2] - out.x[b]) * mx + (pts[kk * 2 + 1] - out.z[b]) * mz;
        if (d > maxD) maxD = d;
      }
      out.bulge[b] = maxD;
    }
    return out;
  }

  /**
   * 由上下两环的分界点构造单元框架：
   * _mb/_mt 底/顶边中点，_X 平均宽度向量，_Y 竖向（含内倾），_Z 水平外法线（单位）。
   * @returns {number} 单元外凸量
   */
  _bayFrame(D0, D1, b, y0, y1, f0, f1) {
    const nb = D0.count;
    const b1 = (b + 1) % nb;
    const yb = lerp(y0, y1, f0);
    const yt = lerp(y0, y1, f1);
    _A.set(lerp(D0.x[b], D1.x[b], f0), yb, lerp(D0.z[b], D1.z[b], f0));
    _B.set(lerp(D0.x[b1], D1.x[b1], f0), yb, lerp(D0.z[b1], D1.z[b1], f0));
    _C.set(lerp(D0.x[b1], D1.x[b1], f1), yt, lerp(D0.z[b1], D1.z[b1], f1));
    _D.set(lerp(D0.x[b], D1.x[b], f1), yt, lerp(D0.z[b], D1.z[b], f1));
    _mb.addVectors(_A, _B).multiplyScalar(0.5);
    _mt.addVectors(_D, _C).multiplyScalar(0.5);
    _X.subVectors(_B, _A).add(_tmp.subVectors(_C, _D)).multiplyScalar(0.5);
    _Y.subVectors(_mt, _mb);
    _Z.set(D0.nx[b] + D0.nx[b1] + D1.nx[b] + D1.nx[b1], 0, D0.nz[b] + D0.nz[b1] + D1.nz[b] + D1.nz[b1]);
    if (_Z.lengthSq() < 1e-12) _Z.set(1, 0, 0);
    _Z.normalize();
    return Math.max(D0.bulge[b], D1.bulge[b]);
  }

  /** 以当前 _bayFrame 结果写入一块玻璃实例 */
  _pushGlass(buf, bulge, style, floor, u, v, noise, rng) {
    const F = this.facade;
    _Zp.crossVectors(_X, _Y);
    if (_Zp.dot(_Z) < 0) {
      _X.negate();
      _Zp.negate();
    }
    if (_Zp.lengthSq() < 1e-12) _Zp.copy(_Z);
    _Zp.normalize();
    const jit = F.panelTiltJitter;
    if (jit > 0) {
      // 单位板位于 z=0 平面，扰动 Z 列只影响法线，不改变几何位置
      _Xp.copy(_X).normalize();
      _Yp.copy(_Y).normalize();
      _Zp.addScaledVector(_Xp, (rng() - 0.5) * 2 * jit).addScaledVector(_Yp, (rng() - 0.5) * 2 * jit).normalize();
    }
    _O.copy(_mb).addScaledVector(_Z, F.glassOffset + bulge);
    const t = 0.9 + 0.07 * noise + 0.03 * rng();
    _tint[0] = t * 0.97;
    _tint[1] = t * 0.99;
    _tint[2] = t;
    buf.push(_X, _Y, _Zp, _O, _tint[0], _tint[1], _tint[2], floor, u, v, style);
  }

  /** 以当前 _bayFrame 结果写入一组百叶实例 */
  _pushLouvre(buf, bulge, style, floor, u, v, rng) {
    const F = this.facade;
    _Zp.copy(_Z).multiplyScalar(F.louvreDepth);
    if (_tmp.crossVectors(_X, _Y).dot(_Zp) < 0) _X.negate();
    _O.copy(_mb).addScaledVector(_Z, F.louvreOffset + bulge);
    const c = 0.9 + 0.1 * rng();
    buf.push(_X, _Y, _Zp, _O, c, c, c, floor, u, v, style);
  }

  /** 在分界点 b 处写入一根竖向翼片（跨越 y0→y1，含内倾） */
  _pushFin(buf, D0, D1, b, y0, y1, spec, rng, floor, u, v, style) {
    _A.set(D0.x[b], y0, D0.z[b]);
    _B.set(D1.x[b], y1, D1.z[b]);
    _Z.set(D0.nx[b] + D1.nx[b], 0, D0.nz[b] + D1.nz[b]);
    if (_Z.lengthSq() < 1e-12) _Z.set(1, 0, 0);
    _Z.normalize();
    _Y.subVectors(_B, _A);
    _X.crossVectors(_Y, _Z).normalize().multiplyScalar(spec.width);
    _Zp.copy(_Z).multiplyScalar(spec.depth);
    if (_tmp.crossVectors(_X, _Y).dot(_Zp) < 0) _X.negate();
    _O.copy(_A).addScaledVector(_Z, -0.02);
    const c = 0.93 + 0.07 * rng();
    buf.push(_X, _Y, _Zp, _O, c, c, c, floor, u, v, style);
  }

  /** 楼层横向接缝带：外侧面 + 上下面，沿单元分界点闭合 */
  _emitTransom(acc, D, y, floor, th) {
    const F = this.facade;
    const n = D.count;
    const hh = th * 0.5;
    const yb = y - hh;
    const yt = y + hh;
    const uS = D.perimeter / n / 3;
    const outOff = (i) => F.transomOuter + Math.max(D.bulge[i], D.bulge[(i - 1 + n) % n]);
    const inOff = F.transomInner;

    emitBand(
      acc,
      0,
      n,
      true,
      (i, side, out) => {
        const o = outOff(i);
        out[0] = D.x[i] + D.nx[i] * o;
        out[1] = side ? yt : yb;
        out[2] = D.z[i] + D.nz[i] * o;
      },
      (i, out) => {
        out[0] = D.nx[i];
        out[1] = 0;
        out[2] = D.nz[i];
      },
      floor,
      uS
    );
    for (const [yy, ny] of [
      [yt, 1],
      [yb, -1]
    ]) {
      emitBand(
        acc,
        0,
        n,
        true,
        (i, side, out) => {
          const o = side ? outOff(i) : inOff;
          out[0] = D.x[i] + D.nx[i] * o;
          out[1] = yy;
          out[2] = D.z[i] + D.nz[i] * o;
        },
        (i, out) => {
          out[0] = 0;
          out[1] = ny;
          out[2] = 0;
        },
        floor,
        uS
      );
    }
  }

  /** 退台女儿墙：沿下层 tier 顶环、仅在退台宽度足够处生成 */
  _emitParapet(acc, lower, upper, floor) {
    const P = this.facade.parapet;
    if (!P || !(P.height > 0)) return;
    const N = this.profile.N;
    const segOn = new Uint8Array(N);
    let anyOn = false;
    let allOn = true;
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      const on =
        lower.radii[j] - upper.radii[j] > P.minTerrace && lower.radii[j1] - upper.radii[j1] > P.minTerrace;
      segOn[j] = on ? 1 : 0;
      if (on) anyOn = true;
      else allOn = false;
    }
    if (!anyOn) return;

    const runs = [];
    if (allOn) {
      runs.push({ verts: Array.from({ length: N }, (_, j) => j), closed: true });
    } else {
      let j0 = 0;
      while (segOn[j0]) j0++;
      for (let k = 1; k <= N; k++) {
        const j = (j0 + k) % N;
        if (segOn[j] && !segOn[(j - 1 + N) % N]) {
          const verts = [j];
          let jj = j;
          while (segOn[jj]) {
            jj = (jj + 1) % N;
            verts.push(jj);
          }
          runs.push({ verts, closed: false });
        }
      }
    }

    const pts = lower.pts;
    const nrm = lower.nrm;
    const y0 = lower.y;
    const y1 = y0 + P.height;
    const uS = ringPerimeter(lower) / N / 3;

    for (const run of runs) {
      const vs = run.verts;
      const cnt = vs.length;
      const pos = (i, off, out, y) => {
        const j = vs[i];
        out[0] = pts[j * 2] + nrm[j * 2] * off;
        out[1] = y;
        out[2] = pts[j * 2 + 1] + nrm[j * 2 + 1] * off;
      };
      // 外侧面
      emitBand(
        acc,
        0,
        cnt,
        run.closed,
        (i, side, out) => pos(i, P.outer, out, side ? y1 : y0),
        (i, out) => {
          const j = vs[i];
          out[0] = nrm[j * 2];
          out[1] = 0;
          out[2] = nrm[j * 2 + 1];
        },
        floor,
        uS
      );
      // 内侧面（朝向平台）
      emitBand(
        acc,
        0,
        cnt,
        run.closed,
        (i, side, out) => pos(i, -P.inner, out, side ? y1 : y0),
        (i, out) => {
          const j = vs[i];
          out[0] = -nrm[j * 2];
          out[1] = 0;
          out[2] = -nrm[j * 2 + 1];
        },
        floor,
        uS
      );
      // 顶面
      emitBand(
        acc,
        0,
        cnt,
        run.closed,
        (i, side, out) => pos(i, side ? P.outer : -P.inner, out, y1),
        (i, out) => {
          out[0] = 0;
          out[1] = 1;
          out[2] = 0;
        },
        floor,
        uS
      );
      // 端部封口
      if (!run.closed && cnt >= 2) {
        const caps = [
          [vs[0], vs[1], -1],
          [vs[cnt - 1], vs[cnt - 2], -1]
        ];
        for (const [j, jn, sign] of caps) {
          let tx = pts[jn * 2] - pts[j * 2];
          let tz = pts[jn * 2 + 1] - pts[j * 2 + 1];
          const tl = Math.hypot(tx, tz) || 1;
          tx = (tx / tl) * sign;
          tz = (tz / tl) * sign;
          const ox = pts[j * 2];
          const oz = pts[j * 2 + 1];
          const nx = nrm[j * 2];
          const nz = nrm[j * 2 + 1];
          const ix = ox - nx * P.inner;
          const iz = oz - nz * P.inner;
          const ex = ox + nx * P.outer;
          const ez = oz + nz * P.outer;
          const a = acc.addVertex(ix, y0, iz, tx, 0, tz, 0, 0, 1, 1, 1, floor);
          acc.addVertex(ex, y0, ez, tx, 0, tz, 1, 0, 1, 1, 1, floor);
          acc.addVertex(ex, y1, ez, tx, 0, tz, 1, 1, 1, 1, 1, floor);
          acc.addVertex(ix, y1, iz, tx, 0, tz, 0, 1, 1, 1, 1, floor);
          addOrientedQuad(acc, 0, a, a + 1, a + 2, a + 3);
        }
      }
    }
  }

  /** 由实例缓冲创建 InstancedMesh（几何体克隆以挂载独立的 aFacade 实例属性） */
  _createInstancedMesh(name, unitGeometry, material, buf, castShadow) {
    if (buf.count === 0) return null;
    const geometry = unitGeometry.clone();
    geometry.setAttribute('aFacade', new THREE.InstancedBufferAttribute(new Float32Array(buf.a), 4));
    const mesh = new THREE.InstancedMesh(geometry, material, buf.count);
    mesh.name = name;
    mesh.instanceMatrix.array.set(buf.m);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(buf.c), 3);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    if (typeof mesh.computeBoundingSphere === 'function') {
      if (typeof mesh.computeBoundingBox === 'function') mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    } else {
      // 旧版本 InstancedMesh 以单位几何包围球裁剪，会被错误剔除
      mesh.frustumCulled = false;
    }
    this._geometries.push(geometry);
    return mesh;
  }

  _buildFacade(tiers) {
    const F = this.facade;
    const p = this.params;
    const m = this.materials;
    const detail = this.facadeDetail;
    const frng = createRng((this.seed ^ 0x3c6ef372) >>> 0);
    this._facadeRng = frng;

    const glassBuf = new InstanceBuffer();
    const podiumBuf = new InstanceBuffer();
    const louvreBuf = new InstanceBuffer();
    const finBuf = new InstanceBuffer();
    const trim = new MeshAccumulator(1);

    const Htot = p.totalHeight;
    const th = Math.max(0, F.transomHeight);
    const majorEvery = Math.max(1, Math.round(F.finMajorEvery));
    const tierInfo = [];

    tiers.forEach((tier, ti) => {
      const rings = this._ringCache[ti];
      if (!rings || rings.length < 2) return;
      const isCrown = tier.kind === 'crown';
      const bw = (isCrown ? F.crownBayWidth : F.bayWidth) / detail;
      let nb = Math.max(24, Math.round(ringPerimeter(rings[0]) / bw));
      if (!isCrown) nb = Math.max(majorEvery, Math.round(nb / majorEvery) * majorEvery);
      const divs = rings.map((r) => this._divideRing(r, nb));
      tierInfo.push({
        index: tier.index,
        kind: tier.kind,
        bays: nb,
        bands: rings.length - 1,
        bayWidthBottom: divs[0].perimeter / nb,
        bayWidthTop: divs[divs.length - 1].perimeter / nb
      });

      for (let k = 0; k < rings.length - 1; k++) {
        const D0 = divs[k];
        const D1 = divs[k + 1];
        const y0 = rings[k].y;
        const y1 = rings[k + 1].y;
        const h = y1 - y0;
        if (h <= 1e-6) continue;
        const floor = isCrown ? -1 : tier.ringFloors[k];
        const mech = !isCrown && this._mechanicalFloors.has(floor);
        const fGap = isCrown ? 0 : Math.min(0.45, (th * 0.5) / h);
        const noise = isCrown ? 0.5 : this._floorNoise[floor] ?? 0.5;
        const vNorm = y0 / Htot;
        const finStyle = isCrown ? FACADE_STYLE.CROWN_LOUVRE : FACADE_STYLE.TOWER_GLASS;

        for (let b = 0; b < nb; b++) {
          const uNorm = b / nb;
          const bulge = this._bayFrame(D0, D1, b, y0, y1, fGap, 1 - fGap);
          if (isCrown) {
            this._pushLouvre(louvreBuf, bulge, FACADE_STYLE.CROWN_LOUVRE, floor, uNorm, vNorm, frng);
          } else if (mech) {
            this._pushLouvre(louvreBuf, bulge, FACADE_STYLE.MECH_LOUVRE, floor, uNorm, vNorm, frng);
          } else {
            this._pushGlass(glassBuf, bulge, FACADE_STYLE.TOWER_GLASS, floor, uNorm, vNorm, noise, frng);
          }
          const spec = isCrown ? F.crownFin : b % majorEvery === 0 ? F.finMajor : F.finMinor;
          this._pushFin(finBuf, D0, D1, b, y0, y1, spec, frng, floor, uNorm, vNorm, finStyle);
        }
      }

      if (!isCrown && th > 0) {
        for (let k = 1; k < rings.length; k++) {
          this._emitTransom(trim, divs[k], rings[k].y, tier.ringFloors[k], th);
        }
      }
    });

    for (let ti = 0; ti < tiers.length - 1; ti++) {
      const lowerRings = this._ringCache[ti];
      const lower = lowerRings[lowerRings.length - 1];
      const upper = this._ringCache[ti + 1][0];
      if (Math.abs(lower.y - upper.y) > 1e-3) continue;
      const floor = tiers[ti].kind === 'body' ? tiers[ti].floor1 : -1;
      this._emitParapet(trim, lower, upper, floor);
    }

    // 裙楼玻璃幕墙
    let podiumInfo = null;
    const pod = this._podiumRing;
    if (pod && pod.y1 > pod.y0) {
      const perim = ringPerimeter(pod);
      const nb = Math.max(24, Math.round(perim / (F.podiumBayWidth / detail)));
      const D = this._divideRing(pod, nb);
      const wallH = pod.y1 - pod.y0;
      const rows = Math.max(1, Math.ceil(wallH / F.podiumLiteHeight));
      const liteH = wallH / rows;
      const gap = Math.min(0.2, 0.03 / liteH);
      for (let r = 0; r < rows; r++) {
        const ya = pod.y0 + r * liteH;
        const yb = ya + liteH;
        for (let b = 0; b < nb; b++) {
          const bulge = this._bayFrame(D, D, b, ya, yb, gap, 1 - gap);
          this._pushGlass(podiumBuf, bulge, FACADE_STYLE.PODIUM_GLASS, -2, b / nb, ya / Htot, 0.5, frng);
        }
      }
      for (let b = 0; b < nb; b++) {
        this._pushFin(finBuf, D, D, b, pod.y0, pod.y1, F.podiumFin, frng, -2, b / nb, pod.y0 / Htot, FACADE_STYLE.PODIUM_GLASS);
      }
      podiumInfo = { bays: nb, rows, bayWidth: perim / nb, liteHeight: liteH };
    }

    const panelGeo = createGlassPanelGeometry();
    const finGeo = createFinGeometry();
    const louvreGeo = createLouvreGeometry(Math.max(2, Math.round(F.louvreSlats)));

    const meshes = {
      glass: this._createInstancedMesh('facade-glass', panelGeo, m.facadeGlass, glassBuf, false),
      podiumGlass: this._createInstancedMesh('facade-podium-glass', panelGeo, m.facadeGlass, podiumBuf, false),
      louvres: this._createInstancedMesh('facade-louvres', louvreGeo, m.facadeLouvre, louvreBuf, false),
      fins: this._createInstancedMesh('facade-fins', finGeo, m.facadeMetal, finBuf, false),
      trim: null
    };
    panelGeo.dispose();
    finGeo.dispose();
    louvreGeo.dispose();

    let trimTriangles = 0;
    if (trim.vertexCount > 0) {
      const trimGeometry = trim.build();
      this._geometries.push(trimGeometry);
      trimTriangles = trimGeometry.index.count / 3;
      const trimMesh = new THREE.Mesh(trimGeometry, m.facadeMetal);
      trimMesh.name = 'facade-trim';
      trimMesh.castShadow = true;
      trimMesh.receiveShadow = true;
      meshes.trim = trimMesh;
    }

    const group = new THREE.Group();
    group.name = 'facade';
    for (const key of Object.keys(meshes)) {
      if (meshes[key]) group.add(meshes[key]);
      else delete meshes[key];
    }
    this._facadeMeshes = meshes;
    this._facadeGroup = group;

    // 采样源：仅面板类构件（玻璃 / 百叶），直接引用 GPU 缓冲对应的 Float32Array
    this._facadeSource = [];
    for (const key of ['glass', 'podiumGlass', 'louvres']) {
      const mesh = meshes[key];
      if (!mesh) continue;
      this._facadeSource.push({
        key,
        m: mesh.instanceMatrix.array,
        a: mesh.geometry.getAttribute('aFacade').array,
        count: mesh.count
      });
    }
    this._facadeSampleCache = new Map();

    const info = {
      detail,
      params: JSON.parse(JSON.stringify(F)),
      styles: { ...FACADE_STYLE },
      tiers: tierInfo,
      podium: podiumInfo,
      counts: {
        glass: glassBuf.count,
        podiumGlass: podiumBuf.count,
        louvres: louvreBuf.count,
        fins: finBuf.count,
        trimTriangles
      },
      totalInstances: glassBuf.count + podiumBuf.count + louvreBuf.count + finBuf.count
    };
    return { group, info };
  }

  /* ---------------------------- 公共接口 ---------------------------- */

  /**
   * 在幕墙面板（玻璃 / 百叶）表面按面积加权随机采样点。
   * 签名为本实现定义：
   * @param {number} count 采样数量
   * @param {object} [options]
   * @param {number} [options.seed] 随机种子（默认由生成器种子派生）
   * @param {number[]} [options.styles] 仅采样这些 FACADE_STYLE
   * @param {number} [options.offset=0.05] 沿法线外移距离
   * @returns {{count:number, positions:Float32Array, normals:Float32Array, floors:Float32Array, styles:Float32Array}|null}
   */
  sampleFacade(count, options = {}) {
    if (!this._facadeSource || this._facadeSource.length === 0) return null;
    const n = Math.max(0, Math.floor(count || 0));
    const styles = Array.isArray(options.styles) ? options.styles : null;
    const offset = options.offset ?? 0.05;
    const key = styles ? styles.slice().sort((a, b) => a - b).join(',') : 'all';

    let cache = this._facadeSampleCache.get(key);
    if (!cache) {
      const cum = [];
      const src = [];
      const inst = [];
      let total = 0;
      this._facadeSource.forEach((s, si) => {
        for (let i = 0; i < s.count; i++) {
          if (styles && !styles.includes(s.a[i * 4 + 3])) continue;
          const o = i * 16;
          _X.set(s.m[o], s.m[o + 1], s.m[o + 2]);
          _Y.set(s.m[o + 4], s.m[o + 5], s.m[o + 6]);
          const area = _tmp.crossVectors(_X, _Y).length();
          if (area <= 0) continue;
          total += area;
          cum.push(total);
          src.push(si);
          inst.push(i);
        }
      });
      cache = {
        cum: Float64Array.from(cum),
        src: Uint16Array.from(src),
        inst: Uint32Array.from(inst),
        total
      };
      this._facadeSampleCache.set(key, cache);
    }

    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const floors = new Float32Array(n);
    const stylesOut = new Float32Array(n);
    if (cache.cum.length === 0 || n === 0) {
      return { count: 0, positions, normals, floors, styles: stylesOut };
    }

    const rng = createRng((options.seed ?? (this.seed ^ 0x9e3779b9)) >>> 0);
    const cum = cache.cum;
    for (let k = 0; k < n; k++) {
      const target = rng() * cache.total;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      const s = this._facadeSource[cache.src[lo]];
      const i = cache.inst[lo];
      const o = i * 16;
      _X.set(s.m[o], s.m[o + 1], s.m[o + 2]);
      _Y.set(s.m[o + 4], s.m[o + 5], s.m[o + 6]);
      _Z.set(s.m[o + 8], s.m[o + 9], s.m[o + 10]).normalize();
      _O.set(s.m[o + 12], s.m[o + 13], s.m[o + 14]);
      const u = rng() - 0.5;
      const v = rng();
      _O.addScaledVector(_X, u).addScaledVector(_Y, v).addScaledVector(_Z, offset);
      positions[k * 3] = _O.x;
      positions[k * 3 + 1] = _O.y;
      positions[k * 3 + 2] = _O.z;
      normals[k * 3] = _Z.x;
      normals[k * 3 + 1] = _Z.y;
      normals[k * 3 + 2] = _Z.z;
      floors[k] = s.a[i * 4];
      stylesOut[k] = s.a[i * 4 + 3];
    }
    return { count: n, positions, normals, floors, styles: stylesOut };
  }

  /** 幕墙统计信息（深拷贝）；未生成时返回 null */
  getFacadeInfo() {
    const info = this.data && this.data.facade;
    return info ? JSON.parse(JSON.stringify(info)) : null;
  }

  /** 幕墙网格集合 { glass, podiumGlass, louvres, fins, trim }（仅包含实际生成的键）；未生成时返回 null */
  getFacadeMeshes() {
    return this._facadeMeshes ? { ...this._facadeMeshes } : null;
  }

  /**
   * 显示/隐藏幕墙
   * @param {boolean} visible
   * @param {string} [part] 可选：'glass' | 'podiumGlass' | 'louvres' | 'fins' | 'trim'；缺省时作用于整个幕墙组
   * @returns {boolean} 是否成功
   */
  setFacadeVisible(visible = true, part) {
    if (!this._facadeGroup) return false;
    if (part === undefined || part === null) {
      this._facadeGroup.visible = !!visible;
      return true;
    }
    const mesh = this._facadeMeshes && this._facadeMeshes[part];
    if (!mesh) return false;
    mesh.visible = !!visible;
    return true;
  }

  /** 场景统计：网格数、实例数、三角形、顶点、绘制调用（按材质分组估算） */
  getStats() {
    const stats = {
      // Stage 1 兼容字段（只读派生值，不参与 Stage 2 的统计逻辑）
      id: BurjKhalifaGenerator.id,
      height: this.data ? this.data.measuredHeight : 0,
      bodyTopY: this.bodyTopY,
      floors: this.params.floorCount,
      setbacks: this.data ? this.data.setbacks.length : 0,
      tiers: this.data ? this.data.tiers.length : 0,
      generated: !!this.group,
      meshes: 0,
      instancedMeshes: 0,
      instances: 0,
      drawCalls: 0,
      triangles: 0,
      vertices: 0,
      geometries: this._geometries.length,
      materials: 0,
      textures: this._textures.length,
      facade: this.data && this.data.facade ? { ...this.data.facade.counts } : null
    };
    if (!this.group) return stats;
    const mats = new Set();
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      const pos = g.getAttribute('position');
      const vcount = pos ? pos.count : 0;
      const tris = (g.index ? g.index.count : vcount) / 3;
      const mult = o.isInstancedMesh ? o.count : 1;
      if (o.isInstancedMesh) {
        stats.instancedMeshes++;
        stats.instances += o.count;
      } else {
        stats.meshes++;
      }
      stats.triangles += tris * mult;
      stats.vertices += vcount * mult;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of list) mats.add(mat);
      stats.drawCalls += Array.isArray(o.material) ? Math.max(1, g.groups.length) : 1;
    });
    stats.triangles = Math.round(stats.triangles);
    stats.materials = mats.size;
    return stats;
  }

  /** 释放生成器创建的全部 GPU 资源；外部提供的材质不释放 */
  dispose() {
    if (this.group && this.group.parent) this.group.parent.remove(this.group);
    if (this._facadeMeshes) {
      for (const mesh of Object.values(this._facadeMeshes)) {
        if (mesh && mesh.isInstancedMesh && typeof mesh.dispose === 'function') mesh.dispose();
      }
    }
    for (const g of this._geometries) g.dispose();
    this._geometries = [];

    if (this.materials) {
      for (const key of this._ownedMaterialKeys) {
        const mat = this.materials[key];
        if (mat && typeof mat.dispose === 'function') mat.dispose();
      }
    }
    this._ownedMaterialKeys.clear();
    for (const t of this._textures) t.dispose();
    this._textures = [];
    this.materials = this._externalMaterials;
    this._ownsMaterials = !this._externalMaterials;

    this.group = null;
    this.data = null;
    this._ringCache = null;
    this._surfaceCache = null;
    this._facadeSource = null;
    this._facadeSampleCache = null;
    this._facadeMeshes = null;
    this._facadeGroup = null;
    this._facadeRng = null;
    this._floorNoise = null;
    this._podiumRing = null;
    this._baseWingLengths = null;
  }


  /* 第一阶段兼容接口恢复 */

  _getSurfaceCache() {
    if (this._surfaceCache) return this._surfaceCache;
    const surfaces = this.data.surfaces;
    let triCount = 0;
    for (const s of surfaces) {
      const g = s.geometry;
      triCount += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    }
    const tri = new Float32Array(triCount * 9);
    const faceNormals = new Float32Array(triCount * 3);
    const cdf = new Float64Array(triCount);
    const sid = new Uint8Array(triCount);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    let t = 0;
    let acc = 0;
    surfaces.forEach((s, si) => {
      const g = s.geometry;
      const pos = g.attributes.position;
      const index = g.index;
      const count = index ? index.count : pos.count;
      for (let i = 0; i < count; i += 3) {
        const ia = index ? index.getX(i) : i;
        const ib = index ? index.getX(i + 1) : i + 1;
        const ic = index ? index.getX(i + 2) : i + 2;
        a.fromBufferAttribute(pos, ia);
        b.fromBufferAttribute(pos, ib);
        c.fromBufferAttribute(pos, ic);
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        e1.cross(e2);
        const len = e1.length();
        acc += len * 0.5;
        const o = t * 9;
        tri[o] = a.x; tri[o + 1] = a.y; tri[o + 2] = a.z;
        tri[o + 3] = b.x; tri[o + 4] = b.y; tri[o + 5] = b.z;
        tri[o + 6] = c.x; tri[o + 7] = c.y; tri[o + 8] = c.z;
        if (len > 0) {
          faceNormals[t * 3] = e1.x / len;
          faceNormals[t * 3 + 1] = e1.y / len;
          faceNormals[t * 3 + 2] = e1.z / len;
        } else {
          faceNormals[t * 3 + 1] = 1;
        }
        cdf[t] = acc;
        sid[t] = si;
        t++;
      }
    });
    this._surfaceCache = { tri, faceNormals, cdf, sid, total: acc, triCount };
    return this._surfaceCache;
  }

  getSurfaceGeometries() {
    return this.data ? this.data.surfaces.slice() : [];
  }

  getTiers() {
    return this.data ? this.data.tiers.map((t) => ({ ...t, wingLengths: t.wingLengths.slice(), ringYs: t.ringYs.slice() })) : [];
  }

  getFloorLevels() {
    return this.data ? this.data.floorLevels.slice() : new Float32Array(0);
  }

  getSetbackSchedule() {
    return this.data ? this.data.setbacks.map((s) => ({ ...s })) : [];
  }

  getProfileAt(y) {
    if (!this.data) return null;
    const tiers = this.data._tiersInternal;
    const tier = tiers.find((t) => y >= t.y0 && y <= t.y1);
    if (!tier) return null;
    const section = this._sectionAt(tier, y);
    const radii = this.profile.evaluate(section);
    return {
      y,
      tierIndex: tier.index,
      kind: tier.kind,
      section: { ...section, wingLengths: section.wingLengths.slice() },
      radii,
      points: this.profile.toPoints(radii),
      normals: this.profile.normals(radii)
    };
  }

  sampleSurface(count, seed = this.seed + 1013) {
    if (!this.data) throw new Error('BurjKhalifaGenerator.sampleSurface(): 请先调用 generate()');
    const cache = this._getSurfaceCache();
    const rng = createRng(seed);
    const n = Math.max(0, Math.floor(count));
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const surfaceIds = new Uint8Array(n);
    const { tri, faceNormals, cdf, sid, total, triCount } = cache;

    for (let s = 0; s < n; s++) {
      const target = rng() * total;
      let lo = 0;
      let hi = triCount - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      let u = rng();
      let v = rng();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const w = 1 - u - v;
      const o = lo * 9;
      positions[s * 3] = tri[o] * w + tri[o + 3] * u + tri[o + 6] * v;
      positions[s * 3 + 1] = tri[o + 1] * w + tri[o + 4] * u + tri[o + 7] * v;
      positions[s * 3 + 2] = tri[o + 2] * w + tri[o + 5] * u + tri[o + 8] * v;
      normals[s * 3] = faceNormals[lo * 3];
      normals[s * 3 + 1] = faceNormals[lo * 3 + 1];
      normals[s * 3 + 2] = faceNormals[lo * 3 + 2];
      surfaceIds[s] = sid[lo];
    }
    return { positions, normals, surfaceIds, count: n };
  }
}

/* ------------------------------------------------------------------ */
/* 【估算】尺寸常量（config.js 未提供对应字段，以下均为外观近似值）       */
/* ------------------------------------------------------------------ */
const SPIRE_ESTIMATE = Object.freeze({
  baseRadiusFactor: 0.8, // 底部半径 = 最上层塔冠核心半径 × 系数
  minBaseRadius: 1.2,
  taperExponent: 0.85,
  tipRadius: 0.12,
  tipLength: 0.6,
  flangeAt: [0.22, 0.45, 0.68], // 检修平台凸缘相对高度
  flangeThickness: 0.7,
  flangeMinExtension: 0.5,
  flangeExtensionFactor: 0.45,
  steps: 64,
  radialSegments: 48
});

const PODIUM_ESTIMATE = Object.freeze({
  height: 10.5,
  plinth: 1.2,
  coping: 0.9,
  outerOffset: 18
});

const ENTRANCE_ESTIMATE = Object.freeze({
  width: 16,
  depth: 7,
  thickness: 0.4,
  height: 5.5,
  embed: 0.5,
  columnRadius: 0.25,
  columnInset: 0.8
});

/* ------------------------------------------------------------------ */
/* 网格辅助函数                                                        */
/* ------------------------------------------------------------------ */
const _pa = [0, 0, 0];
const _na = [0, 1, 0];

/** 闭合折线周长（ring.pts 为 XZ 交错数组） */
function ringPerimeter(ring) {
  const pts = ring.pts;
  const N = pts.length / 2;
  let total = 0;
  for (let j = 0; j < N; j++) {
    const j1 = (j + 1) % N;
    total += Math.hypot(pts[j1 * 2] - pts[j * 2], pts[j1 * 2 + 1] - pts[j * 2 + 1]);
  }
  return total;
}

/** 按顶点 a 的法线确定绕序后添加三角形（避免手工推导绕序出错） */
function addOrientedTriangle(acc, group, a, b, c) {
  const P = acc.positions;
  const Nn = acc.normals;
  const ax = P[a * 3];
  const ay = P[a * 3 + 1];
  const az = P[a * 3 + 2];
  const e1x = P[b * 3] - ax;
  const e1y = P[b * 3 + 1] - ay;
  const e1z = P[b * 3 + 2] - az;
  const e2x = P[c * 3] - ax;
  const e2y = P[c * 3 + 1] - ay;
  const e2z = P[c * 3 + 2] - az;
  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  const dot = cx * Nn[a * 3] + cy * Nn[a * 3 + 1] + cz * Nn[a * 3 + 2];
  if (dot < 0) acc.addTriangle(group, a, c, b);
  else acc.addTriangle(group, a, b, c);
}

function addOrientedQuad(acc, group, a, b, c, d) {
  addOrientedTriangle(acc, group, a, b, c);
  addOrientedTriangle(acc, group, a, c, d);
}

/**
 * 生成两条平行折线之间的条带
 * posFn(i, side, out) 写入第 i 点在 side(0/1) 一侧的位置；nrmFn(i, out) 写入法线
 */
function emitBand(acc, group, count, closed, posFn, nrmFn, floor, uScale, shade = 1) {
  if (count < 2) return;
  const segs = closed ? count : count - 1;
  const base = acc.vertexCount;
  for (let i = 0; i <= segs; i++) {
    const k = i % count;
    nrmFn(k, _na);
    const u = i * uScale;
    posFn(k, 0, _pa);
    acc.addVertex(_pa[0], _pa[1], _pa[2], _na[0], _na[1], _na[2], u, 0, shade, shade, shade, floor);
    posFn(k, 1, _pa);
    acc.addVertex(_pa[0], _pa[1], _pa[2], _na[0], _na[1], _na[2], u, 1, shade, shade, shade, floor);
  }
  for (let i = 0; i < segs; i++) {
    const a = base + i * 2;
    addOrientedQuad(acc, group, a, a + 2, a + 3, a + 1);
  }
}


/* 建筑生成器注册表：兼容第一阶段 main.js */
export const BUILDING_GENERATORS = Object.freeze({
  [BurjKhalifaGenerator.id]: BurjKhalifaGenerator
});
