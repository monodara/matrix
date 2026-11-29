/**
 * src/world/building-runtime.js
 * Stage 6C：由 Building Adapter 公共接口派生的 Generic Building Runtime。
 * 纯数据适配，不依赖 THREE；效果模块继续消费它们熟悉的 generator 形状。
 */
export function createBuildingRuntime(adapter, instanceId) {
  if (!adapter || typeof adapter.getRoot !== 'function') {
    throw new TypeError('createBuildingRuntime 需要 BuildingAdapter');
  }
  const runtime = {
    group: adapter.getRoot(),
    data: {
      id: instanceId,
      totalHeight: adapter.getHeight(),
      measuredHeight: adapter.getHeight()
    },
    getSurfaceGeometries: () => adapter.getSurfaces(),
    sampleSurface: (...args) => adapter.sampleSurface(...args),
    getStats: () => adapter.getStats(),
    dispose: () => adapter.dispose()
  };
  const optional = [
    'sampleFacade', 'getFacadeMeshes', 'setFacadeVisible', 'getFacadeInfo',
    'getTiers', 'getSetbackSchedule', 'getProfileAt'
  ];
  for (const name of optional) {
    if (typeof adapter[name] === 'function') runtime[name] = (...args) => adapter[name](...args);
  }
  return runtime;
}
