/**
 * src/burj-generator.js
 * 哈利法塔程序化建筑生成器
 *
 * 几何方法：
 *  - Y 形平面以“极坐标半径函数 r(θ)”描述：核心筒 + 三个“体育场形”翼楼（矩形 + 半圆端部），
 *    通过 p-范数平滑并集合并，得到圆弧翼端与柔和内角。该形状对中心呈星形，
 *    因此每个楼层截面都可用相同角向采样表示，保证上下环顶点一一对应。
 *  - 每个退台段（tier）在楼层线位置生成截面环，环间连接为外墙四边形。
 *  - 相邻 tier 在退台高度处生成水平平台（环形带），形成螺旋式交错退台。
 *  - 塔冠为三段收缩的小型 Y 截面，尖塔使用 LatheGeometry 旋转体并带检修平台凸缘。
 */

import * as THREE from 'three';
import { BURJ_PARAMS, createRng } from './config.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 塔身网格的材质分组索引 */
export const SURFACE_GROUP = Object.freeze({ GLASS: 0, MECHANICAL: 1, ROOF: 2 });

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
/* 默认材质（基础 PBR，后续阶段由独立材质系统替换）                     */
/* ------------------------------------------------------------------ */
function createDefaultMaterials() {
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
  return { glass, mechanical, roof, steel, podiumGlass, stone, canopy };
}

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
   * @param {object} [options.materials] 外部材质集合（提供则生成器不负责释放）
   */
  constructor(options = {}) {
    this.params = options.params || BURJ_PARAMS;
    this.seed = (options.seed ?? 828) >>> 0;
    this.radialSegments = Math.max(96, Math.round(options.radialSegments ?? 360));
    this.materials = options.materials || null;
    this._ownsMaterials = !options.materials;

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
    this._surfaceCache = null;
  }

  /** 生成完整建筑，返回 THREE.Group */
  generate() {
    this.dispose();
    if (!this.materials) {
      this.materials = createDefaultMaterials();
      this._ownsMaterials = true;
    }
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

    group.add(podium, tower, spire, entrances);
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
      ]
    };
    return group;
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

  /* ---------------------------- 网格构建 ---------------------------- */

  _emitRing(acc, radii, normals, y, floor, tint) {
    const N = this.radialSegments;
    const H = this.params.totalHeight;
    const prof = this.profile;
    const base = acc.vertexCount;
    for (let j = 0; j <= N; j++) {
      const jj = j % N;
      const r = radii[jj];
      acc.addVertex(
        r * prof.cosT[jj], y, r * prof.sinT[jj],
        normals[jj * 2], 0, normals[jj * 2 + 1],
        j / N, y / H,
        tint[0], tint[1], tint[2],
        floor
      );
    }
    return base;
  }

  _emitWallRow(acc, b0, b1, group) {
    const N = this.radialSegments;
    for (let j = 0; j < N; j++) {
      const a = b0 + j;
      const b = b0 + j + 1;
      const c = b1 + j + 1;
      const d = b1 + j;
      acc.addTriangle(group, a, c, b);
      acc.addTriangle(group, a, d, c);
    }
  }

  /** 退台平台：外环（下段截面）与内环（上段截面）之间的水平环带 */
  _emitTerrace(acc, lower, upper, y, floor, group = SURFACE_GROUP.ROOF) {
    const N = this.radialSegments;
    const H = this.params.totalHeight;
    const prof = this.profile;
    const o0 = acc.vertexCount;
    for (let j = 0; j <= N; j++) {
      const jj = j % N;
      acc.addVertex(lower[jj] * prof.cosT[jj], y, lower[jj] * prof.sinT[jj], 0, 1, 0, j / N, y / H, 1, 1, 1, floor);
    }
    const n0 = acc.vertexCount;
    for (let j = 0; j <= N; j++) {
      const jj = j % N;
      acc.addVertex(upper[jj] * prof.cosT[jj], y, upper[jj] * prof.sinT[jj], 0, 1, 0, j / N, y / H, 1, 1, 1, floor);
    }
    for (let j = 0; j < N; j++) {
      const j0 = j % N;
      const j1 = (j + 1) % N;
      const d = (lower[j0] - upper[j0]) + (lower[j1] - upper[j1]);
      if (d > 0.01) {
        acc.addTriangle(group, o0 + j, n0 + j + 1, o0 + j + 1);
        acc.addTriangle(group, o0 + j, n0 + j, n0 + j + 1);
      }
    }
  }

  /** 顶面封口（扇形三角化，法线向上） */
  _emitCap(acc, radii, y, group, floor) {
    const N = this.radialSegments;
    const H = this.params.totalHeight;
    const prof = this.profile;
    const center = acc.addVertex(0, y, 0, 0, 1, 0, 0.5, y / H, 1, 1, 1, floor);
    const b = acc.vertexCount;
    for (let j = 0; j <= N; j++) {
      const jj = j % N;
      acc.addVertex(radii[jj] * prof.cosT[jj], y, radii[jj] * prof.sinT[jj], 0, 1, 0, j / N, y / H, 1, 1, 1, floor);
    }
    for (let j = 0; j < N; j++) acc.addTriangle(group, center, b + j + 1, b + j);
  }

  _buildTower(acc, tiers, rng) {
    let prevRadii = null;
    let lastY = 0;
    for (const tier of tiers) {
      const bases = [];
      let firstRadii = null;
      let lastRadii = null;
      for (let k = 0; k < tier.ringYs.length; k++) {
        const y = tier.ringYs[k];
        const radii = this.profile.evaluate(this._sectionAt(tier, y));
        const normals = this.profile.normals(radii);
        // 每层玻璃细微色差（确定性）
        const n = rng();
        const tint = [0.93 + 0.06 * n, 0.95 + 0.045 * n, 0.97 + 0.03 * n];
        bases.push(this._emitRing(acc, radii, normals, y, tier.ringFloors[k], tint));
        if (k === 0) firstRadii = radii;
        lastRadii = radii;
      }
      for (let k = 0; k < bases.length - 1; k++) {
        const floor = tier.ringFloors[k];
        const group =
          tier.kind === 'body' && this._mechanicalFloors.has(floor) ? SURFACE_GROUP.MECHANICAL : SURFACE_GROUP.GLASS;
        this._emitWallRow(acc, bases[k], bases[k + 1], group);
      }
      if (prevRadii) this._emitTerrace(acc, prevRadii, firstRadii, tier.y0, tier.ringFloors[0]);
      prevRadii = lastRadii;
      lastY = tier.y1;
    }
    if (prevRadii) this._emitCap(acc, prevRadii, lastY, SURFACE_GROUP.ROOF, -1);
  }

  _buildSpireGeometry() {
    const s = this.params.spire;
    const H = this.params.totalHeight;
    const y0 = s.baseY;
    const yTaperEnd = H - s.tipLength;
    const radiusAt = (y) => {
      const t = clamp01((y - y0) / (yTaperEnd - y0));
      return lerp(s.baseRadius, s.tipRadius, Math.pow(t, s.taperExponent));
    };
    const V = (r, y) => new THREE.Vector2(r, y);
    const pts = [V(radiusAt(y0), y0)];
    const h = s.platformHeight / 2;
    for (let yp = y0 + s.platformInterval; yp < yTaperEnd - s.platformInterval * 0.5; yp += s.platformInterval) {
      const r0 = radiusAt(yp - h);
      const r1 = radiusAt(yp + h);
      const e = s.platformExtra * (0.35 + r0 / s.baseRadius);
      pts.push(V(r0, yp - h), V(r0 + e, yp - h + 0.05), V(r1 + e, yp + h - 0.05), V(r1, yp + h));
    }
    pts.push(V(s.tipRadius, yTaperEnd));
    pts.push(V(s.tipRadius * 0.45, H - 1.5));
    pts.push(V(0, H)); // 尖顶严格位于 828 m
    const geometry = new THREE.LatheGeometry(pts, s.radialSegments);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  _buildPodiumGeometry() {
    const pp = this.params.podium;
    const acc = new MeshAccumulator(3);
    const white = [1, 1, 1];
    let prevRadii = null;
    let lastY = 0;
    for (const tier of pp.tiers) {
      const L = new Array(this.params.wingCount).fill(tier.wingLength);
      const radii = this.profile.evaluate({
        wingLengths: L,
        wingHalfWidth: tier.wingHalfWidth,
        coreRadius: tier.coreRadius
      });
      const normals = this.profile.normals(radii);
      const bases = tier.ringYs.map((y) => this._emitRing(acc, radii, normals, y, -2, white));
      for (let k = 0; k < bases.length - 1; k++) {
        const group = k < tier.plinthRows ? 1 : 0; // 1 = 石材基座，0 = 玻璃
        this._emitWallRow(acc, bases[k], bases[k + 1], group);
      }
      if (prevRadii) this._emitTerrace(acc, prevRadii, radii, tier.ringYs[0], -2, 2);
      prevRadii = radii;
      lastY = tier.ringYs[tier.ringYs.length - 1];
    }
    this._emitCap(acc, prevRadii, lastY, 2, -2);
    return acc.build();
  }

  _buildEntrances() {
    const e = this.params.podium.entrance;
    const tipL = this.params.podium.tiers[0].wingLength;
    const m = this.materials;
    const group = new THREE.Group();
    group.name = 'entrances';

    const vault = new THREE.CylinderGeometry(e.vaultRadius, e.vaultRadius, e.length, 32, 1, true, 0, Math.PI);
    vault.rotateZ(Math.PI / 2); // 轴线转为 +X，半圆拱面朝上
    const colGeo = new THREE.CylinderGeometry(e.columnRadius, e.columnRadius, e.springHeight, 12);
    colGeo.translate(0, e.springHeight / 2, 0);
    this._geometries.push(vault, colGeo);

    const total = this.wingAngles.length * 2 * e.columnsPerSide;
    const columns = new THREE.InstancedMesh(colGeo, m.canopy, total);
    columns.name = 'entrance-columns';
    columns.castShadow = true;
    const mat = new THREE.Matrix4();
    let idx = 0;
    const alongStart = 4;
    const alongEnd = e.length / 2 - 0.6;

    for (const phi of this.wingAngles) {
      const dx = Math.cos(phi);
      const dz = Math.sin(phi);
      const px = -dz;
      const pz = dx;
      const d = tipL + e.offset;
      const cx = dx * d;
      const cz = dz * d;

      const mesh = new THREE.Mesh(vault, m.canopy);
      mesh.name = 'entrance-vault';
      mesh.position.set(cx, e.springHeight, cz);
      mesh.rotation.y = -phi;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      for (const side of [-1, 1]) {
        for (let k = 0; k < e.columnsPerSide; k++) {
          const t = e.columnsPerSide > 1 ? k / (e.columnsPerSide - 1) : 0;
          const along = lerp(alongStart, alongEnd, t);
          const off = side * e.vaultRadius * 0.96;
          mat.makeTranslation(cx + dx * along + px * off, 0, cz + dz * along + pz * off);
          columns.setMatrixAt(idx++, mat);
        }
      }
    }
    columns.count = idx;
    columns.instanceMatrix.needsUpdate = true;
    group.add(columns);
    return group;
  }

  /* ---------------------------- 公共查询接口 ---------------------------- */

  /** 指定高度的截面（供后续幕墙、LOD、剖面显示使用）；尖塔区间返回 null */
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

  getSetbackSchedule() {
    return this.data ? this.data.setbacks.map((s) => ({ ...s })) : [];
  }

  getTiers() {
    return this.data ? this.data.tiers.map((t) => ({ ...t, wingLengths: t.wingLengths.slice() })) : [];
  }

  getFloorLevels() {
    return this.data ? this.data.floorLevels.slice() : new Float32Array(0);
  }

  /** 表面几何（供 Matrix 粒子、扫描线等后续系统读取，几何体由生成器持有） */
  getSurfaceGeometries() {
    return this.data ? this.data.surfaces.slice() : [];
  }

  /**
   * 按面积加权在建筑表面确定性采样点
   * @param {number} count 采样数量
   * @param {number} [seed]
   * @returns {{positions:Float32Array, normals:Float32Array, surfaceIds:Uint8Array, count:number}}
   */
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

  getStats() {
    let triangles = 0;
    let vertices = 0;
    if (this.group) {
      this.group.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry;
        const inst = o.isInstancedMesh ? o.count : 1;
        triangles += (g.index ? g.index.count / 3 : g.attributes.position.count / 3) * inst;
        vertices += g.attributes.position.count * inst;
      });
    }
    return {
      id: BurjKhalifaGenerator.id,
      height: this.data ? this.data.measuredHeight : 0,
      bodyTopY: this.bodyTopY,
      floors: this.params.floorCount,
      setbacks: this.data ? this.data.setbacks.length : 0,
      tiers: this.data ? this.data.tiers.length : 0,
      triangles: Math.round(triangles),
      vertices
    };
  }

  dispose() {
    if (this.group) {
      this.group.removeFromParent();
      this.group.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
      });
    }
    for (const g of this._geometries) g.dispose();
    this._geometries = [];
    if (this._ownsMaterials && this.materials) {
      for (const key of Object.keys(this.materials)) this.materials[key].dispose();
      this.materials = null;
    }
    this.group = null;
    this.data = null;
    this._surfaceCache = null;
  }
}

/** 建筑生成器注册表：后续加入上海中心、金茂大厦、东方明珠等生成器 */
export const BUILDING_GENERATORS = Object.freeze({
  [BurjKhalifaGenerator.id]: BurjKhalifaGenerator
});