/**
 * src/config.js
 * 全局运行配置 + 哈利法塔建筑参数 + 确定性随机数生成器
 *
 * 重要说明：
 *  - totalHeight = 828 m 为公开的建筑总高度（含尖塔）。
 *  - 其余尺寸（翼楼长度、翼楼宽度、核心筒半径、层高、退台楼层、机电层位置、
 *    冠部与尖塔尺寸、裙楼尺寸）均为根据公开资料与建筑外观进行的【估算/近似】，
 *    不是真实工程图纸数据，仅用于可视化建模。
 */

export const THREE_VERSION = '0.160.0';

const isCoarsePointer =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

/** 运行时配置（渲染、环境、相机、场地） */
export const CONFIG = {
  // 确定性随机种子：保证建筑细节（色调扰动、湖泊形状、表面采样）可复现
  seed: 20100104,
  building: 'burj-khalifa',
  quality: isCoarsePointer ? 'mobile' : 'desktop',

  geometry: {
    // 每个楼层截面环的角向采样数（越高翼楼圆弧端部越平滑）
    radialSegments: isCoarsePointer ? 240 : 360
  },

  render: {
    maxPixelRatio: isCoarsePointer ? 1.5 : 2,
    antialias: true,
    shadows: true,
    shadowMapSize: isCoarsePointer ? 2048 : 4096,
    exposure: 0.55
  },

  environment: {
    sunElevationDeg: 34,
    sunAzimuthDeg: 55,
    turbidity: 5.5,
    rayleigh: 1.4,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.82,
    fogColor: 0xc4d2df,
    fogDensity: 0.0001,
    // 环境反射贴图中地平线以下的“地面”辐射（线性空间，经验值）
    envGroundColor: [0.52, 0.45, 0.36],
    envGroundIntensity: 1.6,
    sunColor: 0xfff0dc,
    sunIntensity: 3.2,
    hemiSky: 0xcfe0ff,
    hemiGround: 0xb39a7c,
    hemiIntensity: 0.55
  },

  camera: {
    fov: 40,
    near: 1.5,
    far: 30000,
    position: [760, 210, 1150],
    target: [0, 330, 0],
    minDistance: 25,
    maxDistance: 7000
  },

  site: {
    groundSize: 16000,
    plazaRadius: 230,
    roadInner: 600,
    roadOuter: 622,
    // 湖泊为示意性水景（位置与形状为程序化近似，非真实迪拜湖测绘）
    lake: { centerX: 300, centerZ: 260, radius: 135 }
  }
};

/**
 * 哈利法塔建筑参数（单位：米）
 * 坐标系：Y 轴向上，XZ 为水平面，原点位于塔中心地面。
 */
export const BURJ_PARAMS = {
  name: 'Burj Khalifa',

  // 【公开数据】建筑总高度（含尖塔）
  totalHeight: 828,

  // 【估算】塔身玻璃幕墙主体：163 层 × 3.6 m ≈ 586.8 m
  // （公开资料中最高使用楼层约在 585 m 附近；此处以平均层高近似，大堂等高层未单独建模）
  floorCount: 163,
  floorHeight: 3.6,

  // Y 形平面：三翼相隔 120°；朝向为场景坐标，不代表真实地理方位
  wingCount: 3,
  wingSpacingDeg: 120,
  planOrientationDeg: 90,

  // 【估算】底层截面：中心至翼端约 60 m，翼楼半宽约 15.5 m，核心筒等效半径约 14 m
  base: { wingLength: 60, wingHalfWidth: 15.5, coreRadius: 14 },
  // 【估算】塔身顶部（约 586.8 m）的翼楼半宽与核心筒半径
  top: { wingHalfWidth: 9.5, coreRadius: 10.5 },
  // 翼宽/核心筒随高度收缩的指数（>1 表示下部收缩较慢）
  taperExponent: 1.15,
  // 翼楼与核心筒的平滑并集指数（越大内角越尖锐）
  profileSmoothing: 9,

  // 【估算】螺旋退台：共 27 次退台，三翼依次轮流（俯视逆时针）退缩，
  // 每翼 9 次，楼层分布呈“下疏上密”
  setbacks: {
    count: 27,
    firstFloor: 20,
    lastFloor: 157,
    distributionExponent: 0.82,
    minWingLength: 11.5,
    order: [0, 1, 2]
  },

  // 【估算】机电/避难层（外观呈深色横向带），区间为闭区间楼层号
  mechanicalFloors: [
    [17, 18],
    [40, 42],
    [73, 75],
    [109, 111],
    [136, 138],
    [154, 156]
  ],

  // 【估算】塔冠：塔身之上三段逐级收缩的小型 Y 形截面，过渡到尖塔
  crown: [
    { height: 16.0, wingLengths: [11.0, 10.5, 10.0], halfWidth: [8.4, 7.8], coreRadius: [9.6, 9.0] },
    { height: 14.0, wingLengths: [9.2, 8.8, 8.4], halfWidth: [6.8, 6.2], coreRadius: [8.0, 7.4] },
    { height: 13.2, wingLengths: [7.2, 7.0, 6.8], halfWidth: [5.4, 4.8], coreRadius: [6.4, 5.8] }
  ],

  // 【估算】钢结构尖塔：自塔冠顶 630 m 起至 828 m。
  // 下列字段与生成器 _buildSpireGeometry 一一对应；修改会改变已验收外观。
  spire: {
    baseY: 630,
    baseRadiusFactor: 0.8, // 底部半径 = 最上层塔冠核心半径 × 系数
    minBaseRadius: 1.2,
    taperExponent: 0.85,
    tipRadius: 0.12,
    tipLength: 0.6,
    flangeAt: [0.22, 0.45, 0.68], // 检修平台凸缘相对高度
    flangeThickness: 0.7,
    flangeMinExtension: 0.5,
    flangeExtensionFactor: 0.45,
    steps: 64,
    radialSegments: 48
  },

  // 【估算/简化】裙楼：单一低层体量 + 三个翼端入口拱廊。
  // 下列字段与生成器 _buildPodiumGeometry / _buildEntrances 一一对应；修改会改变已验收外观。
  podium: {
    height: 10.5,
    plinth: 1.2,
    coping: 0.9,
    outerOffset: 18,
    entrance: {
      width: 16,
      depth: 7,
      thickness: 0.4,
      height: 5.5,
      embed: 0.5,
      columnRadius: 0.25,
      columnInset: 0.8
    }
  }
};

/**
 * mulberry32 确定性伪随机数生成器
 * @param {number} seed
 * @returns {() => number} 返回 [0,1) 的随机数
 */
export function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}