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

function hasFns(obj, names) {
  return !!obj && names.every((n) => typeof obj[n] === 'function');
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
    capabilities,

    generate() { return generator.generate(); },
    getRoot() { return generator.group || null; },
    getStats() { return generator.getStats ? generator.getStats() : null; },
    getHeight() {
      return Number(generator.data?.totalHeight ?? generator.data?.measuredHeight ?? 0);
    },
    getBaseY() { return 0; },
    getBounds() {
      const h = adapter.getHeight();
      // 保守局部包围盒；真实几何 bounds 在 Stage 6B 接入
      return { min: [-80, 0, -80], max: [80, h, 80] };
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
      if (generator.dispose) generator.dispose();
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
