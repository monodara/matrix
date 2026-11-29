/**
 * src/world/building-registry.js
 * Stage 6A：建筑“类型”注册与工厂管理。实例由 World 创建/摆放/持有；Registry 不管理实例生命周期。
 *
 * typeId：静态建筑类型（如 burj-khalifa）
 * instanceId：世界实例唯一 id（同类型可多实例）
 */

import { normalizePlacement } from './legacy-adapter.js';

const REQUIRED_METHODS = [
  'generate', 'getRoot', 'getStats', 'getHeight', 'getBaseY', 'getBounds',
  'getSurfaces', 'sampleSurface', 'dispose'
];

const OPTIONAL_METHODS_BY_CAPABILITY = Object.freeze({
  facade: ['sampleFacade', 'getFacadeMeshes', 'setFacadeVisible', 'getFacadeInfo'],
  structure: ['getTiers', 'getSetbackSchedule', 'getProfileAt'],
  night: ['getNightProfile'],
  wireframe: ['getWireframe'],
  matrixMapping: ['getMatrixMapping'],
  lod: ['getLodLevels'],
  selection: ['getSelectionBounds'],
  spire: ['getSpireInfo']
});

export function assertAdapterContract(adapter) {
  if (!adapter || typeof adapter !== 'object') throw new TypeError('Adapter 必须是对象');
  for (const name of REQUIRED_METHODS) {
    if (typeof adapter[name] !== 'function') throw new TypeError(`Adapter 缺少必需方法 ${name}`);
  }
  if (typeof adapter.typeId !== 'string' || !adapter.typeId) throw new TypeError('Adapter.typeId 必须是非空字符串');
  if (!adapter.capabilities || typeof adapter.capabilities !== 'object') throw new TypeError('Adapter.capabilities 必须是对象');
  for (const [cap, methods] of Object.entries(OPTIONAL_METHODS_BY_CAPABILITY)) {
    if (!adapter.capabilities[cap]) continue;
    for (const name of methods) {
      if (typeof adapter[name] !== 'function') {
        throw new TypeError(`Adapter 声明 capability=${cap}，但缺少 ${name}`);
      }
    }
  }
  return true;
}

export function createBuildingRegistry() {
  const types = new Map();
  const usedInstanceIds = new Set();
  let counter = 0;

  return {
    register(definition) {
      if (!definition || typeof definition.typeId !== 'string' || !definition.typeId) {
        throw new TypeError('register 需要非空 typeId');
      }
      if (typeof definition.factory !== 'function') {
        throw new TypeError('register 需要 factory(typeId, options)');
      }
      if (types.has(definition.typeId)) {
        throw new Error(`建筑类型重复注册：${definition.typeId}`);
      }
      const def = Object.freeze({
        typeId: definition.typeId,
        displayName: definition.displayName || definition.typeId,
        tags: Object.freeze(Array.isArray(definition.tags) ? definition.tags.slice() : []),
        factory: definition.factory,
        // 默认 Registry 工厂创建独立建筑，必须拥有其 Generator；包装外部实例时显式设为 false
        ownsInstances: definition.ownsInstances !== false,
        defaultParams: Object.freeze({ ...(definition.defaultParams || {}) })
      });
      types.set(def.typeId, def);
      return def;
    },

    get(typeId) { return types.get(typeId) || null; },
    has(typeId) { return types.has(typeId); },
    list() { return Array.from(types.values(), (d) => ({ ...d, tags: d.tags.slice() })); },

    /**
     * 创建一个建筑实例记录。不生成几何、不加入场景；这些由 World/调用方决定。
     * @returns {{instanceId, typeId, placement, adapter, disposed, dispose()}}
     */
    create(typeId, options = {}) {
      const def = types.get(typeId);
      if (!def) throw new Error(`未注册的建筑类型：${typeId}`);
      const instanceId = typeof options.instanceId === 'string' && options.instanceId
        ? options.instanceId
        : `${typeId}#${++counter}`;
      if (usedInstanceIds.has(instanceId)) throw new Error(`instanceId 重复：${instanceId}`);
      usedInstanceIds.add(instanceId);

      const placement = normalizePlacement(options.placement);
      let adapter;
      try {
        adapter = def.factory({
          ...def.defaultParams,
          ...options,
          typeId,
          instanceId,
          placement,
          owned: def.ownsInstances
        });
        assertAdapterContract(adapter);
        if (adapter.typeId !== typeId) {
          throw new Error(`Adapter.typeId=${adapter.typeId} 与注册 typeId=${typeId} 不一致`);
        }
        if (def.ownsInstances && adapter.ownership !== 'owned') {
          throw new Error(`Registry 实例要求 owned Adapter，实际为 ${adapter.ownership}`);
        }
      } catch (err) {
        // 工厂已创建但校验失败时，拥有型 Adapter 负责清理自己创建的资源
        if (adapter && def.ownsInstances && typeof adapter.dispose === 'function') {
          try { adapter.dispose(); } catch (disposeErr) { console.error(disposeErr); }
        }
        usedInstanceIds.delete(instanceId);
        throw err;
      }

      let disposed = false;
      return Object.freeze({
        instanceId,
        typeId,
        placement,
        adapter,
        get disposed() { return disposed; },
        dispose() {
          if (disposed) return;
          disposed = true;
          adapter.dispose();
        }
      });
    }
  };
}
