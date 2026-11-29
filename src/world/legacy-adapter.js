/**
 * src/world/legacy-adapter.js
 * Stage 6A：把现有 Generator 包装为通用 BuildingAdapter。
 *
 * 约束：不复制任何建筑生成逻辑；只做接口适配、元数据、能力声明、坐标与资源契约。
 * 本模块不导入 three，可在 Node 中直接测试；root 等 THREE 对象通过 duck typing 传递。
 */

const IDENTITY_SCALE = Object.freeze([1, 1, 1]);

/** 首版只支持平移 + 绕 Y 旋转；明确拒绝非均匀缩放，避免隐式错误。 */
export function normalizePlacement(placement = {}) {
  const position = Array.isArray(placement.position) ? placement.position : [0, 0, 0];
  if (position.length !== 3 || position.some((v) => !Number.isFinite(v))) {
    throw new TypeError('placement.position 必须是长度 3 的有限数字数组');
  }
  const rotationY = Number.isFinite(placement.rotationY) ? placement.rotationY : 0;
  const scale = placement.scale === undefined ? IDENTITY_SCALE : placement.scale;
  if (!Array.isArray(scale) || scale.length !== 3 || scale.some((v) => v !== 1)) {
    throw new TypeError('Stage 6A 只支持 scale=[1,1,1]（暂不支持缩放）');
  }
  return Object.freeze({
    position: Object.freeze([position[0], position[1], position[2]]),
    rotationY,
    scale: IDENTITY_SCALE
  });
}

/** Building Local → World：world = R_y(rotationY) * local + position */
export function buildingLocalToWorld(local, placement, out = [0, 0, 0]) {
  const p = normalizePlacement(placement);
  const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
  const x = local[0], y = local[1], z = local[2];
  out[0] = x * c + z * s + p.position[0];
  out[1] = y + p.position[1];
  out[2] = -x * s + z * c + p.position[2];
  return out;
}

/** World → Building Local：local = R_y(-rotationY) * (world - position) */
export function worldToBuildingLocal(world, placement, out = [0, 0, 0]) {
  const p = normalizePlacement(placement);
  const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
  const dx = world[0] - p.position[0], dy = world[1] - p.position[1], dz = world[2] - p.position[2];
  out[0] = dx * c - dz * s;
  out[1] = dy;
  out[2] = dx * s + dz * c;
  return out;
}

/** 法线只有旋转，无平移；与点坐标转换分开，避免误加 translation。 */
export function buildingNormalToWorld(normal, placement, out = [0, 0, 0]) {
  const p = normalizePlacement(placement);
  const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
  out[0] = normal[0] * c + normal[2] * s;
  out[1] = normal[1];
  out[2] = -normal[0] * s + normal[2] * c;
  return out;
}

export function worldNormalToBuildingLocal(normal, placement, out = [0, 0, 0]) {
  const p = normalizePlacement(placement);
  const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
  out[0] = normal[0] * c - normal[2] * s;
  out[1] = normal[1];
  out[2] = normal[0] * s + normal[2] * c;
  return out;
}

/** Geometry Local → Building Local：instanceMatrix（列主序 16 位） * vec4(local,1) */
export function instancePointToBuildingLocal(local, matrix, out = [0, 0, 0]) {
  const x = local[0], y = local[1], z = local[2];
  out[0] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
  out[1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
  out[2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  return out;
}

/**
 * Geometry Local 法线 → Building Local 法线：使用 instanceMatrix 上 3×3 的逆转置。
 * 返回未归一化结果；调用方按需要归一化。
 */
export function instanceNormalToBuildingLocal(normal, matrix, out = [0, 0, 0]) {
  const a = matrix[0], b = matrix[4], c = matrix[8];
  const d = matrix[1], e = matrix[5], f = matrix[9];
  const g = matrix[2], h = matrix[6], i = matrix[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new TypeError('instanceMatrix 上 3×3 不可逆，无法变换法线');
  }
  const inv = 1 / det;
  // (M^-1)^T = cofactor matrix / det
  const C00 = (e * i - f * h), C01 = (f * g - d * i), C02 = (d * h - e * g);
  const C10 = (c * h - b * i), C11 = (a * i - c * g), C12 = (b * g - a * h);
  const C20 = (b * f - c * e), C21 = (c * d - a * f), C22 = (a * e - b * d);
  const x = normal[0], y = normal[1], z = normal[2];
  out[0] = (C00 * x + C01 * y + C02 * z) * inv;
  out[1] = (C10 * x + C11 * y + C12 * z) * inv;
  out[2] = (C20 * x + C21 * y + C22 * z) * inv;
  return out;
}

/** 列主序 4×4 单位矩阵 */
export function mat4Identity() {
  return Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

/** 列主序矩阵乘法：out = a * b */
export function mat4Multiply(a, b, out = new Array(16)) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[r + c * 4] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] +
        a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
    }
  }
  return out;
}

/** 列主序 4×4 逆矩阵；奇异矩阵返回 null */
export function mat4Invert(a, out = new Array(16)) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  det = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

/** 完整线性变换链：relative = inverse(buildingMatrixWorld) * mesh.matrixWorld * instanceMatrix */
export function relativeMatrix(buildingMatrixWorld, meshMatrixWorld, instanceMatrix = null) {
  const inv = mat4Invert(buildingMatrixWorld || mat4Identity());
  if (!inv) throw new TypeError('buildingMatrixWorld 不可逆');
  const mesh = meshMatrixWorld || mat4Identity();
  const combined = mat4Multiply(inv, mesh);
  return instanceMatrix ? mat4Multiply(combined, instanceMatrix) : combined;
}

/** Geometry Local → Building Local（支持嵌套 Group / Mesh / InstancedMesh） */
export function geometryPointToBuildingLocal(local, buildingMatrixWorld, meshMatrixWorld, instanceMatrix = null, out = [0, 0, 0]) {
  const m = relativeMatrix(buildingMatrixWorld, meshMatrixWorld, instanceMatrix);
  return instancePointToBuildingLocal(local, m, out);
}

/** Geometry Local 法线 → Building Local 法线（完整线性部分的逆转置，未归一化） */
export function geometryNormalToBuildingLocal(normal, buildingMatrixWorld, meshMatrixWorld, instanceMatrix = null, out = [0, 0, 0]) {
  const m = relativeMatrix(buildingMatrixWorld, meshMatrixWorld, instanceMatrix);
  return normalFromMatrix4(normal, m, out);
}

function normalFromMatrix4(normal, matrix, out) {
  const a = matrix[0], b = matrix[4], c = matrix[8];
  const d = matrix[1], e = matrix[5], f = matrix[9];
  const g = matrix[2], h = matrix[6], i = matrix[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new TypeError('相对矩阵线性部分不可逆');
  const inv = 1 / det;
  const C00 = e * i - f * h, C01 = f * g - d * i, C02 = d * h - e * g;
  const C10 = c * h - b * i, C11 = a * i - c * g, C12 = b * g - a * h;
  const C20 = b * f - c * e, C21 = c * d - a * f, C22 = a * e - b * d;
  const x = normal[0], y = normal[1], z = normal[2];
  out[0] = (C00 * x + C01 * y + C02 * z) * inv;
  out[1] = (C10 * x + C11 * y + C12 * z) * inv;
  out[2] = (C20 * x + C21 * y + C22 * z) * inv;
  return out;
}

function hasFns(obj, names) {
  return !!obj && names.every((n) => typeof obj[n] === 'function');
}

// 防止两个“拥有型” Adapter 同时拥有同一 Generator
const ownedGenerators = new WeakSet();

/** 从表面几何计算 Building Local 边界（不含实例展开） */
function geometryBounds(generator, fallbackHeight) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const building = generator.group?.matrixWorld?.elements || mat4Identity();
  const list = generator.getSurfaceGeometries ? generator.getSurfaceGeometries() : [];
  let found = false;
  for (const surface of list) {
    const pos = surface?.geometry?.attributes?.position;
    if (!pos || !pos.array) continue;
    const mesh = surface.matrixWorld?.elements || mat4Identity();
    for (let i = 0; i < pos.array.length; i += 3) {
      const p = geometryPointToBuildingLocal([pos.array[i], pos.array[i + 1], pos.array[i + 2]], building, mesh);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
      found = true;
    }
  }
  if (found) return { min, max };
  const r = Math.max(1, fallbackHeight / 4);
  return { min: [-r, 0, -r], max: [r, fallbackHeight, r] };
}

/**
 * 把旧 Generator 包装为 BuildingAdapter。
 * @param {object} generator 现有生成器实例（不改其源码）
 * @param {object} meta { typeId, displayName, tags }
 */
export function wrapLegacyGenerator(generator, meta = {}) {
  if (!generator || typeof generator.generate !== 'function') {
    throw new TypeError('wrapLegacyGenerator 需要一个带 generate() 的 Generator');
  }
  const Ctor = generator.constructor || {};
  const typeId = meta.typeId || Ctor.id || generator.data?.id || 'unknown';
  const displayName = meta.displayName || Ctor.displayName || typeId;
  const ownership = meta.owned === true ? 'owned' : 'borrowed';
  if (ownership === 'owned') {
    if (ownedGenerators.has(generator)) {
      throw new Error('同一 Generator 已被另一个拥有型 Adapter 拥有');
    }
    ownedGenerators.add(generator);
  }

  let disposed = false;
  const facade = hasFns(generator, ['sampleFacade', 'getFacadeMeshes', 'setFacadeVisible', 'getFacadeInfo']);
  const structure = hasFns(generator, ['getTiers', 'getSetbackSchedule', 'getProfileAt']);
  const capabilities = Object.freeze({
    surfaces: hasFns(generator, ['getSurfaceGeometries', 'sampleSurface']),
    facade,
    structure,
    night: false,      // getNightProfile() 尚未提供；不得用 Burj 专用算法兜底
    wireframe: false,  // getWireframe() 尚未提供
    matrixMapping: null,
    lod: false,
    selection: false,
    spire: false
  });

  const adapter = {
    typeId,
    displayName,
    tags: Object.freeze(Array.isArray(meta.tags) ? meta.tags.slice() : []),
    ownership,
    ownsGenerator: ownership === 'owned',
    capabilities,

    generate() { return generator.generate(); },
    getRoot() { return generator.group || null; },
    getStats() { return generator.getStats ? generator.getStats() : null; },
    getHeight() {
      return Number(generator.data?.totalHeight ?? generator.data?.measuredHeight ?? 0);
    },
    getBaseY() { return 0; },
    getBounds(options = {}) {
      const h = adapter.getHeight();
      // 80 m 是 Burj 专用保守设计边界；通用建筑不得继承该数值。
      if (!options.precise && typeId === 'burj-khalifa') {
        return { min: [-80, 0, -80], max: [80, h, 80] };
      }
      // 当前只覆盖表面几何，不是完整可渲染边界；不展开 instanceMatrix。
      return geometryBounds(generator, h);
    },
    getSurfaces() {
      const list = generator.getSurfaceGeometries ? generator.getSurfaceGeometries() : [];
      return Array.isArray(list) ? list.map((s) => ({ name: s.name, geometry: s.geometry })) : [];
    },
    sampleSurface(count, seed) {
      if (!generator.sampleSurface) return { count: 0, positions: new Float32Array(0), normals: new Float32Array(0), surfaceIds: new Uint8Array(0) };
      return generator.sampleSurface(count, seed);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      // borrowed Adapter 不得释放外部 Generator；owned Adapter 才负责其生命周期
      if (ownership === 'owned' && generator.dispose) generator.dispose();
    }
  };

  if (capabilities.facade) {
    adapter.sampleFacade = (count, options) => generator.sampleFacade(count, options);
    adapter.getFacadeMeshes = () => generator.getFacadeMeshes();
    adapter.setFacadeVisible = (visible, part) => generator.setFacadeVisible(visible, part);
    adapter.getFacadeInfo = () => generator.getFacadeInfo();
  }
  if (capabilities.structure) {
    adapter.getTiers = () => generator.getTiers();
    adapter.getSetbackSchedule = () => generator.getSetbackSchedule();
    adapter.getProfileAt = (y) => generator.getProfileAt(y);
  }

  return Object.freeze(adapter);
}
