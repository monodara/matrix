/**
 * src/visibility-controller.js
 * 建筑主体可见性的唯一写入方。
 *
 * 模式（Geometry 隐藏实体）、调试视图（V 键）、演出（完全粒子态隐藏已溶解几何）
 * 各自持有一个布尔标志，最终可见性 = modeVisible && debugVisible && showVisible。
 * 粒子 Points 不在该 root 内，因此隐藏 root 不会隐藏粒子。
 */

export function createVisibilityController(generator) {
  let modeVisible = true;
  let debugVisible = true;
  let showVisible = true;

  function apply() {
    const group = generator?.group;
    if (!group) return;
    const next = modeVisible && debugVisible && showVisible;
    if (group.visible !== next) group.visible = next;
  }

  return {
    get modeVisible() { return modeVisible; },
    get debugVisible() { return debugVisible; },
    get showVisible() { return showVisible; },
    get visible() { return modeVisible && debugVisible && showVisible; },

    setModeVisible(value) { modeVisible = !!value; apply(); },
    setDebugVisible(value) { debugVisible = !!value; apply(); },
    setShowVisible(value) { showVisible = !!value; apply(); }
  };
}
