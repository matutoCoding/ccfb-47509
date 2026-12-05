// 炮孔布局生成 + 台阶地形几何（坐标约定见 types/本文件头）

import type { Bench, Design, HoleInfo } from './types';
import { deg2rad } from './math';
import { holeId, orderKeys } from './network';

/**
 * 坐标约定（单位 m）：
 *  x —— 沿台阶走向（炮孔列方向）
 *  z —— 垂直走向，+z 指向台阶坡面/主自由面（抛掷主方向）；坡顶线(crest)在 z=0
 *  y —— 高程；台阶顶面(deck) y=H（z<=0 一侧），坡脚(toe) y=0
 *
 * 坡面角 β 为坡面与水平面夹角：坡面水平投影 run = H / tanβ。
 */

export function faceRun(bench: Bench): number {
  return bench.height / Math.tan(deg2rad(bench.faceAngle));
}

export function toeZ(bench: Bench): number {
  return faceRun(bench);
}

/** 地形表面高度函数（含侧向自由面的取包络） */
export function terrainHeight(bench: Bench, x: number, z: number): number {
  const H = bench.height;
  const tanB = Math.tan(deg2rad(bench.faceAngle));
  const run = H / tanB;

  // 主坡面（+z 自由面）
  let h: number;
  if (z <= 0) h = H;
  else if (z >= run) h = 0;
  else h = H - z * tanB;

  // 右侧向自由面（x = +sideEdgeX）
  if (bench.freeFaces.includes('right')) {
    const xr = bench.sideEdgeX;
    let hs: number;
    if (x <= xr) hs = H;
    else if (x >= xr + run) hs = 0;
    else hs = H - (x - xr) * tanB;
    h = Math.min(h, hs);
  }
  // 左侧向自由面（x = -sideEdgeX）
  if (bench.freeFaces.includes('left')) {
    const xl = -bench.sideEdgeX;
    let hs: number;
    if (x >= xl) hs = H;
    else if (x <= xl - run) hs = 0;
    else hs = H - (xl - x) * tanB;
    h = Math.min(h, hs);
  }
  return h;
}

/** 生成设计的全部炮孔（含延时与顺序） */
export function generateHoles(design: Design): HoleInfo[] {
  const { bench, drill, network } = design;
  const { rows, columns, rowSpacing: Rs, holeSpacing: S, subdrill, xOffset } = drill;
  const H = bench.height;
  const order = orderKeys(rows, columns, network.delays);
  const orderMap = new Map<string, number>();
  order.forEach((id, i) => orderMap.set(id, i));

  const holes: HoleInfo[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const id = holeId(r, c);
      // 前排 r=0 距坡顶线一个排距（前排抵抗线=排距），向 -z 逐排后退
      const z = -Rs - r * Rs;
      const x = xOffset + (c - (columns - 1) / 2) * S;
      const depth = H + subdrill;
      holes.push({
        id,
        row: r,
        col: c,
        x,
        z,
        yTop: H,
        yBottom: -subdrill,
        depth,
        charge: drill.chargePerHole,
        delayMs: network.delays[id] ?? 0,
        order: orderMap.get(id) ?? 0,
      });
    }
  }
  return holes;
}

export interface PatternRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
}

export function patternBounds(holes: HoleInfo[], drill: { rowSpacing: number; holeSpacing: number }): PatternRect {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const h of holes) {
    minX = Math.min(minX, h.x);
    maxX = Math.max(maxX, h.x);
    minZ = Math.min(minZ, h.z);
    maxZ = Math.max(maxZ, h.z);
  }
  // 加上半个孔距/排距的负担范围
  minX -= drill.holeSpacing / 2;
  maxX += drill.holeSpacing / 2;
  minZ -= drill.rowSpacing / 2;
  maxZ += drill.rowSpacing / 2; // 前排向坡面方向的负担
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

/** 孔网原位岩石体积 m³ = 孔数 × 排距 × 孔距 × 孔深 */
export function blastedRockVolume(design: Design, holes: HoleInfo[]): number {
  const d = design.drill;
  return holes.length * d.rowSpacing * d.holeSpacing * (design.bench.height + d.subdrill);
}

/**
 * 爆破区块平面足迹（含前排至坡脚的坡面部分）：
 * x 为孔网负担宽度；z 从最后一排后排边缘一直到坡脚线。
 * 用作飞石距离参考系与警戒圆中心。
 */
export function blastFootprintRect(design: Design, holes: HoleInfo[]): PatternRect {
  const d = design.drill;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity;
  for (const h of holes) {
    minX = Math.min(minX, h.x);
    maxX = Math.max(maxX, h.x);
    minZ = Math.min(minZ, h.z);
  }
  const minXEdge = minX - d.holeSpacing / 2;
  const maxXEdge = maxX + d.holeSpacing / 2;
  const minZEdge = minZ - d.rowSpacing / 2;
  const maxZEdge = toeZ(design.bench);
  return {
    minX: minXEdge,
    maxX: maxXEdge,
    minZ: minZEdge,
    maxZ: maxZEdge,
    cx: (minXEdge + maxXEdge) / 2,
    cz: (minZEdge + maxZEdge) / 2,
  };
}

/** 点到炮孔布置矩形的水平距离（在矩形内为 0） */
export function distanceToPatternRect(x: number, z: number, r: PatternRect): number {
  const dx = Math.max(r.minX - x, 0, x - r.maxX);
  const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
  return Math.hypot(dx, dz);
}

export interface TerrainMeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  vertexCount: number;
  /** 网格范围 */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** 构建台阶地形网格（非索引三角形，逐面法线 + 岩性分层着色） */
export function buildTerrainMesh(bench: Bench, lithoColor: [number, number, number]): TerrainMeshData {
  const halfX = bench.sceneHalfX;
  const minZ = -bench.benchWidth - 12; // 台面后侧延伸
  const maxZ = faceRun(bench) + 78;    // 坡脚前的爆堆/飞石区域
  const step = 1.1;

  const nx = Math.ceil((halfX * 2) / step);
  const nz = Math.ceil((maxZ - minZ) / step);
  const dx = (halfX * 2) / nx;
  const dz = (maxZ - minZ) / nz;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];

  const hash = (x: number, z: number) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const vertexColor = (x: number, y: number, z: number, faceSlope: number): [number, number, number] => {
    // 岩性基色 + 水平层理条带 + 噪声
    const band = 0.92 + 0.1 * Math.sin(y * 2.4 + Math.sin(x * 0.15) * 0.8);
    const n = 0.86 + 0.26 * hash(Math.round(x * 2), Math.round(z * 2));
    // 坡面稍暗、台面稍亮
    const shade = faceSlope > 0.5 ? 0.82 : 1.02;
    const r = Math.min(1, lithoColor[0] * band * n * shade);
    const g = Math.min(1, lithoColor[1] * band * n * shade);
    const b = Math.min(1, lithoColor[2] * band * n * shade);
    return [r, g, b];
  };

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ) => {
    // 面法线
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nxr = uy * vz - uz * vy;
    let nyr = uz * vx - ux * vz;
    let nzr = ux * vy - uy * vx;
    const nl = Math.hypot(nxr, nyr, nzr) || 1;
    nxr /= nl; nyr /= nl; nzr /= nl;
    // 保证法线朝上（地形）
    if (nyr < 0) { nxr = -nxr; nyr = -nyr; nzr = -nzr; }
    const slope = Math.hypot(nxr, nzr);
    const pts = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
    for (const [px, py, pz] of pts) {
      positions.push(px, py, pz);
      normals.push(nxr, nyr, nzr);
      const col = vertexColor(px, py, pz, slope);
      colors.push(col[0], col[1], col[2]);
    }
  };

  for (let iz = 0; iz < nz; iz++) {
    const z0 = minZ + iz * dz;
    const z1 = z0 + dz;
    for (let ix = 0; ix < nx; ix++) {
      const x0 = -halfX + ix * dx;
      const x1 = x0 + dx;
      const y00 = terrainHeight(bench, x0, z0);
      const y10 = terrainHeight(bench, x1, z0);
      const y01 = terrainHeight(bench, x0, z1);
      const y11 = terrainHeight(bench, x1, z1);
      // 两个三角形（绕序保证朝上）
      pushTri(x0, y00, z0, x0, y01, z1, x1, y11, z1);
      pushTri(x0, y00, z0, x1, y11, z1, x1, y10, z0);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    vertexCount: positions.length / 3,
    bounds: { minX: -halfX, maxX: halfX, minZ, maxZ },
  };
}
