// 设计生成：台阶几何 -> 炮孔布置 -> 起爆延时；内置四个测试台阶
import type { Design, Hole, NetworkConfig, BenchConfig, LithologyConfig, HolePatternConfig, SimSettings } from './types';
import { hashString } from './mathx';

export const ANFO_DENSITY = 850; // kg/m3
export const EXPLOSIVE_ENERGY = 3.7e6; // J/kg（≈铵油炸药），仅用于相对能量标定

/** 台阶坡面水平投影长度（坡顶到坡趾） */
export function faceRun(bench: BenchConfig): number {
  const a = (bench.faceAngle * Math.PI) / 180;
  return bench.height / Math.tan(a);
}

/**
 * 台阶地形高度场（局部坐标：x 沿走向，z 指向正面自由面/+z，y 向上；坡顶线 z=0）
 * - z <= 0：台阶顶面 y = H
 * - 0 < z < run：坡面 y = H - z*tan(α)
 * - z >= run：台阶底（采场底板） y = 0
 * 侧面自由面（right/left）在简化模型中不改变高度场，仅影响起爆耦合方向权重。
 */
export function terrainHeight(bench: BenchConfig, x: number, z: number): number {
  const H = bench.height;
  const run = faceRun(bench);
  if (z <= 0) return H;
  if (z >= run) return 0;
  return H - (z / run) * H;
}

export function chargeLengthM(chargeKg: number, diameterMm: number): number {
  const d = diameterMm / 1000;
  const area = (Math.PI * d * d) / 4;
  return chargeKg / (ANFO_DENSITY * area);
}

export interface BuiltHoles {
  holes: Hole[];
  /** 爆区平面范围 */
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  /** 爆区中心 */
  center: { x: number; z: number };
  /** 爆区岩石体积 m3（孔网负担面积 × 台阶高度，含前排坡面楔体近似） */
  blastVolume: number;
}

export function buildHoles(bench: BenchConfig, p: HolePatternConfig): BuiltHoles {
  const holes: Hole[] = [];
  const H = bench.height;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      const id = r * p.cols + c;
      const x = (c - (p.cols - 1) / 2) * p.spacing + p.offsetX;
      const z = -p.frontBurden - r * p.rowSpacing;
      const collarY = H;
      const bottomY = -p.subdrill;
      const cLen = chargeLengthM(p.chargeKg, p.diameter);
      let chargeTopY = collarY - p.stemming;
      let chargeBottomY = chargeTopY - cLen;
      // 装药不得超出孔底
      if (chargeBottomY < bottomY + 0.3) {
        chargeBottomY = bottomY + 0.3;
        chargeTopY = chargeBottomY + cLen;
        if (chargeTopY > collarY - 0.2) chargeTopY = collarY - 0.2;
      }
      const hole: Hole = {
        id, row: r, col: c, x, z, collarY, bottomY,
        chargeTopY, chargeBottomY, chargeKg: p.chargeKg, delayMs: 0,
      };
      holes.push(hole);
      minX = Math.min(minX, x - p.spacing / 2);
      maxX = Math.max(maxX, x + p.spacing / 2);
      minZ = Math.min(minZ, z - p.rowSpacing / 2);
      maxZ = Math.max(maxZ, z + p.rowSpacing / 2 + p.frontBurden * 0.0);
    }
  }
  // 前排负担前缘延伸到坡顶线 z=0 附近
  maxZ = Math.max(maxZ, 0.5);
  // 爆区体积：孔网控制面积 × 台阶高（前排按负担到坡顶）
  const area = (maxX - minX) * (maxZ - minZ);
  const blastVolume = area * H * 0.92;
  return {
    holes,
    bounds: { xMin: minX, xMax: maxX, zMin: minZ, zMax: maxZ },
    center: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 },
    blastVolume,
  };
}

/** 按网路模式生成每孔延时（与 holes 顺序一致，row-major） */
export function computeDelays(net: NetworkConfig, holes: Hole[], cols: number): number[] {
  const n = holes.length;
  const out = new Array<number>(n).fill(0);
  const dir = net.waveDir === 0 ? 0 : net.waveDir;
  for (const h of holes) {
    const { row: r, col: c } = h;
    let d = 0;
    switch (net.pattern) {
      case 'simultaneous':
        d = 0;
        break;
      case 'row':
        d = r * net.rowDelayMs;
        break;
      case 'hole':
        if (dir === 0) d = r * net.rowDelayMs + Math.abs(c - (cols - 1) / 2) * net.holeDelayMs;
        else d = r * net.rowDelayMs + c * net.holeDelayMs * (dir > 0 ? 1 : -1) + (dir < 0 ? (cols - 1) * net.holeDelayMs : 0);
        break;
      case 'diagonal': {
        // 斜线平面波：排延时 + 孔延时共同构成推进斜面
        const cTerm = dir === 0 ? Math.abs(c - (cols - 1) / 2) : (dir > 0 ? c : cols - 1 - c);
        d = r * net.rowDelayMs + cTerm * net.holeDelayMs;
        break;
      }
      case 'custom':
        d = net.customDelays[h.id] ?? 0;
        break;
    }
    out[h.id] = Math.max(0, Math.round(d * 10) / 10);
  }
  return out;
}

export function applyDelays(design: Design): Hole[] {
  const built = buildHoles(design.bench, design.holes);
  const delays = computeDelays(design.network, built.holes, design.holes.cols);
  for (const h of built.holes) h.delayMs = delays[h.id] ?? 0;
  return built.holes;
}

export function defaultSimSettings(): SimSettings {
  return { rockCount: 50000, dt: 1 / 60, playbackRate: 1, safetyFactor: 1.3 };
}

function design(
  id: string, name: string, seed: number,
  bench: BenchConfig, lithology: LithologyConfig,
  holes: HolePatternConfig, network: NetworkConfig,
): Design {
  const now = Date.now();
  return {
    id, name, builtin: true,
    createdAt: now - seed * 1000, updatedAt: now - seed * 1000,
    bench, lithology, holes, network, sim: defaultSimSettings(),
  };
}

/** 四个测试台阶（内置，首次启动写入 IndexedDB） */
export function seedDesigns(): Design[] {
  const baseBench = (over: Partial<BenchConfig>): BenchConfig => ({
    name: '测试台阶', height: 12, faceAngle: 70, crestLength: 80, benchWidth: 22,
    freeFaces: ['front'], azimuth: 0, baseElev: 0, ...over,
  });
  const baseLith = (over: Partial<LithologyConfig>): LithologyConfig => ({
    rockName: '含铁石英岩', hardness: 12, ucs: 180, density: 3200,
    jointSpacing: 1.8, jointStrike: 15, jointDip: 65, jointDevelopment: 0.5,
    rockColor: [0.34, 0.31, 0.30], ...over,
  });
  const baseHoles = (over: Partial<HolePatternConfig>): HolePatternConfig => ({
    spacing: 3.4, rowSpacing: 3.2, diameter: 165, subdrill: 1.2,
    chargeKg: 95, stemming: 3.2, rows: 5, cols: 11, frontBurden: 3.0, offsetX: 0, ...over,
  });

  const tb1 = design(
    'tb-01', 'TB-01 标准中深孔台阶（优质延时方案）', 101,
    baseBench({ name: 'TB-01 标准台阶', height: 12, faceAngle: 70, crestLength: 84, benchWidth: 22 }),
    baseLith({}),
    baseHoles({}),
    { pattern: 'diagonal', rowDelayMs: 42, holeDelayMs: 25, waveDir: 1, customDelays: [] },
  );

  const tb2 = design(
    'tb-02', 'TB-02 高陡硬岩台阶（齐发→大块集中）', 202,
    baseBench({ name: 'TB-02 高陡硬岩台阶', height: 16, faceAngle: 76, crestLength: 96, benchWidth: 26 }),
    baseLith({ rockName: '赤铁矿（致密）', hardness: 16, ucs: 245, density: 3400, jointSpacing: 2.6, jointStrike: -20, jointDip: 72, jointDevelopment: 0.28, rockColor: [0.42, 0.24, 0.20] }),
    baseHoles({ spacing: 3.6, rowSpacing: 3.4, diameter: 200, subdrill: 1.5, chargeKg: 160, stemming: 3.8, rows: 6, cols: 12, frontBurden: 3.2 }),
    { pattern: 'simultaneous', rowDelayMs: 0, holeDelayMs: 0, waveDir: 1, customDelays: [] },
  );

  const tb3 = design(
    'tb-03', 'TB-03 风化软岩台阶（长延时→过散飞石）', 303,
    baseBench({ name: 'TB-03 风化软岩台阶', height: 10, faceAngle: 62, crestLength: 72, benchWidth: 20 }),
    baseLith({ rockName: '风化片岩', hardness: 5, ucs: 58, density: 2600, jointSpacing: 0.8, jointStrike: 42, jointDip: 55, jointDevelopment: 0.85, rockColor: [0.45, 0.40, 0.32] }),
    baseHoles({ spacing: 3.0, rowSpacing: 2.8, diameter: 140, subdrill: 1.0, chargeKg: 72, stemming: 2.6, rows: 4, cols: 10, frontBurden: 2.8 }),
    { pattern: 'row', rowDelayMs: 110, holeDelayMs: 0, waveDir: 1, customDelays: [] },
  );

  const tb4 = design(
    'tb-04', 'TB-04 双自由面拐角台阶（斜线起爆）', 404,
    baseBench({ name: 'TB-04 拐角双自由面台阶', height: 14, faceAngle: 68, crestLength: 64, benchWidth: 24, freeFaces: ['front', 'right'], azimuth: 0 }),
    baseLith({ rockName: '磁铁矿', hardness: 10, ucs: 150, density: 3300, jointSpacing: 1.4, jointStrike: 78, jointDip: 60, jointDevelopment: 0.62, rockColor: [0.26, 0.27, 0.30] }),
    baseHoles({ spacing: 3.2, rowSpacing: 3.0, diameter: 165, subdrill: 1.2, chargeKg: 112, stemming: 3.0, rows: 5, cols: 9, frontBurden: 3.0, offsetX: -3 }),
    { pattern: 'diagonal', rowDelayMs: 35, holeDelayMs: 30, waveDir: -1, customDelays: [] },
  );

  return [tb1, tb2, tb3, tb4];
}

export function newDesignFrom(template: Design, name: string): Design {
  const id = 'd-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const copy: Design = JSON.parse(JSON.stringify(template));
  copy.id = id;
  copy.name = name;
  copy.builtin = false;
  copy.createdAt = Date.now();
  copy.updatedAt = Date.now();
  copy.result = undefined;
  return copy;
}

export function designSeed(design: Design): number {
  return hashString(design.id + design.name);
}
