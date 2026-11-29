/**
 * src/visibility-controller.js
 * 建筑主体可见性的唯一写入方。
 *
 * 模式（Geometry 隐藏实体）与调试视图（V 键）各自持有一个布尔标志，
 * 最终可见性 = modeVisible && debugVisible。这样两个系统互不覆盖。
 */

export function createVisibilityController(generator) {
  let modeVisible = true;
  let debugVisible = true;

  function apply() {
    const group = generator?.group;
    if (!group) return;
    const next = modeVisible && debugVisible;
    if (group.visible !== next) group.visible = next;
  }

  return {
    get modeVisible() { return modeVisible; },
    get debugVisible() { return debugVisible; },
    get visible() { return modeVisible && debugVisible; },

    setModeVisible(value) { modeVisible = !!value; apply(); },
    setDebugVisible(value) { debugVisible = !!value; apply(); }
  };
}
