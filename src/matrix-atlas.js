/**
 * src/matrix-atlas.js
 * Stage 3：程序化字符图集（不加载任何外部图片或字体资产）
 *
 * 用 Canvas 2D 把数字、拉丁字符与自绘抽象符号绘制成一张灰度图集，
 * 作为 Shader 的字形遮罩。同一 seed 必得同一张图集。
 */

import * as THREE from 'three';
import { createRng } from './config.js';

/** 优先使用的可见字符；不足的格子由自绘抽象符号填充 */
const GLYPH_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:;<=>?[]{}()/\\|+-*%$#@!~^&';

/**
 * 绘制一个抽象符号（模拟片假名/汉字的笔画），完全由随机数驱动。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx 格子中心 X
 * @param {number} cy 格子中心 Y
 * @param {number} size 格子边长
 * @param {() => number} rng
 */
function drawAbstractGlyph(ctx, cx, cy, size, rng) {
  const half = size * 0.34;
  const lw = Math.max(1.5, size * 0.075);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = lw;
  ctx.lineCap = 'square';
  const strokes = 2 + Math.floor(rng() * 3);
  for (let s = 0; s < strokes; s++) {
    const x0 = cx + (rng() * 2 - 1) * half;
    const y0 = cy + (rng() * 2 - 1) * half;
    const horizontal = rng() > 0.45;
    const len = half * (0.5 + rng() * 1.1);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    if (horizontal) {
      ctx.lineTo(x0 + len * (rng() > 0.5 ? 1 : -1), y0);
    } else {
      ctx.lineTo(x0, y0 + len * (rng() > 0.5 ? 1 : -1));
    }
    ctx.stroke();
  }
}

/**
 * 创建字符图集。
 * @param {object} [options]
 * @param {number} [options.seed=20100104] 确定性种子
 * @param {number} [options.cellSize=32] 单格像素边长
 * @param {number} [options.cols=16] 列数
 * @param {number} [options.rows=16] 行数
 * @returns {{texture: THREE.CanvasTexture, cols: number, rows: number, count: number, dispose: () => void}}
 */
export function createAtlas(options = {}) {
  const seed = Number.isFinite(options.seed) ? options.seed : 20100104;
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
  ctx.font = `bold ${Math.round(cellSize * 0.84)}px monospace`;

  const rng = createRng(seed >>> 0);
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = col * cellSize + cellSize * 0.5;
    const cy = row * cellSize + cellSize * 0.5;
    if (i < GLYPH_CHARS.length) {
      ctx.fillStyle = '#ffffff';
      ctx.fillText(GLYPH_CHARS[i], cx, cy);
      // 轻微描边，避免细笔画在远距离采样后消失
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1, cellSize * 0.055);
      ctx.strokeText(GLYPH_CHARS[i], cx, cy);
    } else {
      drawAbstractGlyph(ctx, cx, cy, cellSize, rng);
    }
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
