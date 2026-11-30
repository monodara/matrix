/**
 * src/world/mock-building.js
 * Stage 6D.1：简单 Mock 建筑（立方体 / 开放式桁架）。
 *
 * 不是真实地标；只用于多实例管理、Bounds、演出与资源所有权测试。
 * 生成器形状与 Burj Generator 的公共接口一致，不依赖其私有字段。
 */
import * as THREE from 'three';
import { createRng } from '../config.js';

function finish(surfaces, group, typeId, height, material) {
  let triangles = 0;
  let vertices = 0;
  for (const s of surfaces) {
    const g = s.geometry;
    const pos = g.attributes.position;
    triangles += Math.floor((g.index ? g.index.count : pos.count) / 3);
    vertices += pos.count;
  }
  group.updateMatrixWorld(true);
  for (const s of surfaces) {
    if (!s.matrixWorld) s.matrixWorld = group.matrixWorld.elements.slice();
  }
  return {
    data: { id: typeId, totalHeight: height, measuredHeight: height },
    group,
    generate() { return group; },
    getSurfaceGeometries() { return surfaces.slice(); },
    sampleSurface(count, seed = 1) {
      const n = Math.max(0, Math.floor(count));
      const rng = createRng(seed >>> 0);
      const positions = new Float32Array(n * 3);
      const normals = new Float32Array(n * 3);
      const surfaceIds = new Uint8Array(n);
      const all = [];
      for (let si = 0; si < surfaces.length; si++) {
        const pos = surfaces[si].geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) all.push([pos.getX(i), pos.getY(i), pos.getZ(i), si]);
      }
      for (let i = 0; i < n && all.length; i++) {
        const p = all[Math.floor(rng() * all.length)];
        positions.set([p[0], p[1], p[2]], i * 3);
        normals.set([0, 1, 0], i * 3);
        surfaceIds[i] = p[3];
      }
      return { positions, normals, surfaceIds, count: n };
    },
    getStats() {
      return {
        id: typeId, generated: true, height, triangles, vertices,
        meshes: surfaces.length, instancedMeshes: 0, instances: 0,
        drawCalls: surfaces.length, geometries: surfaces.length,
        materials: 1, textures: 0
      };
    },
    getWireframe() {
      const out = [];
      for (const s of surfaces) {
        const m = new THREE.Matrix4().fromArray(s.matrixWorld);
        const bb = s.geometry.boundingBox || (s.geometry.computeBoundingBox(), s.geometry.boundingBox);
        if (!bb) continue;
        const v = new THREE.Vector3();
        const corners = [];
        for (const x of [bb.min.x, bb.max.x]) {
          for (const y of [bb.min.y, bb.max.y]) {
            for (const z of [bb.min.z, bb.max.z]) {
              corners.push(v.set(x, y, z).applyMatrix4(m).toArray());
            }
          }
        }
        const edges = [[0,1],[1,3],[3,2],[2,0],[4,5],[5,7],[7,6],[6,4],[0,4],[1,5],[2,6],[3,7]];
        for (const [a, b] of edges) out.push(...corners[a], ...corners[b]);
      }
      return out;
    },
    dispose() {
      for (const s of surfaces) s.geometry.dispose();
      material.dispose();
      group.clear();
    }
  };
}

function mockMaterial() {
  return new THREE.MeshStandardMaterial({ color: 0x557799, roughness: 0.7, metalness: 0.1 });
}

export function createMockCubeGenerator(options = {}) {
  const height = Number.isFinite(options.height) ? options.height : 120;
  const width = Number.isFinite(options.width) ? options.width : 40;
  const material = mockMaterial();
  const geometry = new THREE.BoxGeometry(width, height, width);
  geometry.translate(0, height / 2, 0);
  const group = new THREE.Group();
  group.name = 'MockCube';
  group.add(new THREE.Mesh(geometry, material));
  const surfaces = [{ name: 'cube', geometry }];
  return finish(surfaces, group, 'mock-cube', height, material);
}

export function createMockTrussGenerator(options = {}) {
  const height = Number.isFinite(options.height) ? options.height : 160;
  const width = Number.isFinite(options.width) ? options.width : 60;
  const levels = Math.max(2, Math.floor(options.levels || 6));
  const thickness = Math.max(0.5, options.thickness || 1.6);
  const group = new THREE.Group();
  group.name = 'MockTruss';
  const material = mockMaterial();
  const surfaces = [];
  for (let level = 0; level < levels; level++) {
    const y = (height * level) / (levels - 1);
    const bar = new THREE.BoxGeometry(width, thickness, thickness);
    bar.translate(0, y, -width / 2);
    const back = new THREE.BoxGeometry(width, thickness, thickness);
    back.translate(0, y, width / 2);
    surfaces.push({ name: `beam-z-${level}`, geometry: bar }, { name: `beam-zb-${level}`, geometry: back });
  }
  for (const side of [-1, 1]) {
    for (const z of [-1, 1]) {
      const post = new THREE.BoxGeometry(thickness, height, thickness);
      post.translate((side * width) / 2, height / 2, (z * width) / 2);
      surfaces.push({ name: `post-${side}-${z}`, geometry: post });
    }
  }
  for (const s of surfaces) group.add(new THREE.Mesh(s.geometry, material));
  const generator = finish(surfaces, group, 'mock-truss', height, material);
  // 小规模夜间窗格：验证通用 Night 能力接口，不伪造真实地标灯光。
  generator.getNightProfile = () => ({
    windows: {
      positions: new Float32Array([0, height * 0.4, width / 2, 0, height * 0.7, width / 2]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1]),
      width: 1.2, height: 2.2, seed: 17
    }
  });
  return generator;
}

export const MOCK_GENERATORS = Object.freeze({
  'mock-cube': createMockCubeGenerator,
  'mock-truss': createMockTrussGenerator
});
