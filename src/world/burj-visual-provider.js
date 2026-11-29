/**
 * src/world/burj-visual-provider.js
 * Stage 6C：Burj 专用 Night / Geometry 视觉能力提供器。
 *
 * 只调用已在 Stage 5 验收的覆盖层工厂（mode-controller.js 导出），
 * 不在通用控制器或 WorldShell 中复制任何 Burj 专用常量。
 * 覆盖层坐标为 Building Local；由 ModeController 的 overlayParent 跟随 root。
 */
import { createBurjNightOverlay, createBurjGeometryOverlay } from '../mode-controller.js';

export function createBurjVisualProvider(generator) {
  if (!generator || typeof generator.getProfileAt !== 'function') {
    throw new TypeError('createBurjVisualProvider 需要已生成的 Burj Generator');
  }
  return Object.freeze({
    typeId: 'burj-khalifa',

    /** 返回 {group,getOpacity,setOpacity,dispose}；无能力时返回空覆盖层而非 null */
    getNightOverlay() {
      return createBurjNightOverlay(generator);
    },

    getGeometryOverlay() {
      return createBurjGeometryOverlay(generator);
    }
  });
}
