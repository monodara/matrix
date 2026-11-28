/**
 * src/matrix-atlas.js
 * Stage 3：程序化字符图集（不加载任何外部图片或字体资产）
 *
 * 只绘制两个字符：0 和 1。Canvas 2D 生成灰度遮罩供 Shader 采样。
 * 所有格子都填充 0/1，shader 的 hash 索引只会选中这两个字形。
 */

import * as THREE from 'three';

/** 二进制字符：只有 0 和 1 */
const GLYPH_CHARS = '01';

/**
 * 创建字符图集。
 * @param {object} [options]
 * @param {number} [options.seed=20100104] 保留参数以兼容调用方；图集内容固定为 0/1
 * @param {number} [options.cellSize=32] 单格像素边长
 * @param {number} [options.cols=16] 列数
 * @param {number} [options.rows=16] 行数
 * @returns {{texture: THREE.CanvasTexture, cols: number, rows: number, count: number, dispose: () => void}}
 */
export function createAtlas(options = {}) {
  const cellSize = Math.max(8, Math.floor(options.cellSize || 32));
  const cols = Math.max(1, Math.floor(options.cols || 16));
  const rows = Math.max(1, Math.floor(options.rows || 16));
  const count = cols * rows;

  const canvas = document.createElement('canvas');
  canvas.width = cols * cellSize;
  canvas.height = rows * cellSize;
  const ctx = canvas.getContext('2d', { alpha: false });

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.font = `bold ${Math.round(cellSize * 0.84)}px monospace`;
  ctx.lineWidth = Math.max(1, cellSize * 0.055);

  // 偶数格画 0，奇数格画 1；两者各占一半，hash 选择等价于随机的 0/1
  for (let i = 0; i < count; i++) {
    const cx = (i % cols) * cellSize + cellSize * 0.5;
    const cy = Math.floor(i / cols) * cellSize + cellSize * 0.5;
    const ch = GLYPH_CHARS[i % GLYPH_CHARS.length];
    ctx.fillText(ch, cx, cy);
    ctx.strokeText(ch, cx, cy);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return {
    texture,
    cols,
    rows,
    count,
    dispose() {
      texture.dispose();
    }
  };
}
