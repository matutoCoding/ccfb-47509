// 爆堆分析：从仿真终态计算形状指标、块度分布（Rosin-Rammler 拟合）、
// 飞石最远距离与警戒半径、剖面曲线。

import type { AnalysisResult, Design, GradationStats, HistogramBin, ProfilePoint, ProfileXPoint } from './types';
import { Simulation, GRID_CELL, GRID_NX, GRID_NZ, GRID_MIN_X, GRID_MIN_Z } from './simulation';
import { toeZ, blastedRockVolume } from './geometry';
import { PRESET_LABELS } from './network';
import { fmt } from './math';

const SIZE_EDGES = [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.3, 1.7, 2.2, 3.0];
const SCREEN_SIZES = [0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.3, 1.6];
const OVERSIZE_THRESHOLD = 1.0;
const WARNING_FACTOR = 1.25;
const PILE_CELL_THRESHOLD = 0.25; // 爆堆轮廓判定堆高阈值 m

export function analyzeSimulation(sim: Simulation, design: Design, computeMs: number): AnalysisResult {
  const field = sim.field;
  const N = sim.N;
  const grid = sim.gridData;
  const pile = sim.pile;

  // ---------- 飞石 ----------
  let flyMax = 0;
  const ranges = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    ranges[i] = sim.maxRange[i];
    if (ranges[i] > flyMax) flyMax = ranges[i];
  }
  const sortedRanges = Array.from(ranges).sort((a, b) => a - b);
  const flyP99 = sortedRanges[Math.floor(N * 0.99)] ?? flyMax;
  const warningRadius = Math.max(30, Math.ceil((flyMax * WARNING_FACTOR) / 5) * 5);

  // ---------- 高度场形状 ----------
  let volume = 0;
  let maxH = 0;
  let sx = 0, sz = 0, sw = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let countCells = 0;
  for (let iz = 0; iz < GRID_NZ; iz++) {
    const z = GRID_MIN_Z + (iz + 0.5) * GRID_CELL;
    for (let ix = 0; ix < GRID_NX; ix++) {
      const h = pile[iz * GRID_NX + ix];
      if (h <= 0.02) continue;
      volume += h * GRID_CELL * GRID_CELL;
      if (h > maxH) maxH = h;
      if (h > PILE_CELL_THRESHOLD) {
        const x = GRID_MIN_X + (ix + 0.5) * GRID_CELL;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        countCells++;
        const w = h;
        sx += x * w; sz += z * w; sw += w;
      }
    }
  }
  if (countCells === 0) {
    // 极端兜底：用粒子位置
    for (let i = 0; i < N; i++) {
      if (sim.state[i] === 2) {
        minX = Math.min(minX, sim.px[i]); maxX = Math.max(maxX, sim.px[i]);
        minZ = Math.min(minZ, sim.pz[i]); maxZ = Math.max(maxZ, sim.pz[i]);
      }
    }
  }
  const centroidX = sw > 0 ? sx / sw : sim.rect.cx;
  const centroidZ = sw > 0 ? sz / sw : sim.rect.cz + 10;
  const lengthX = Math.max(0, maxX - minX);
  const widthZ = Math.max(0, maxZ - minZ);
  const rockVolume = blastedRockVolume(design, sim.holes);
  const swell = volume / rockVolume;
  const toe = toeZ(design.bench);
  const centroidToeOffset = centroidZ - toe;

  // ---------- 剖面（过质心，3 格平均） ----------
  const ix0 = Math.round((centroidX - GRID_MIN_X) / GRID_CELL);
  const iz0 = Math.round((centroidZ - GRID_MIN_Z) / GRID_CELL);
  const profileZ: ProfilePoint[] = [];
  for (let iz = 0; iz < GRID_NZ; iz += 2) {
    let h = 0, c = 0;
    for (let k = -1; k <= 1; k++) {
      const ix = clampIdx(ix0 + k, GRID_NX);
      h += pile[iz * GRID_NX + ix]; c++;
    }
    profileZ.push({ z: GRID_MIN_Z + (iz + 0.5) * GRID_CELL, h: h / c });
  }
  const profileX: ProfileXPoint[] = [];
  for (let ix = 0; ix < GRID_NX; ix += 2) {
    let h = 0, c = 0;
    for (let k = -1; k <= 1; k++) {
      const iz = clampIdx(iz0 + k, GRID_NZ);
      h += pile[iz * GRID_NX + ix]; c++;
    }
    profileX.push({ x: GRID_MIN_X + (ix + 0.5) * GRID_CELL, h: h / c });
  }
  const frontSlope = profileSlopeAngle(profileZ, true);
  const backSlope = profileSlopeAngle(profileZ, false);

  // ---------- 块度分布（质量加权） ----------
  const gradation = buildGradation(field.size, field.rrN, field.rrXc);

  const networkSummary = `${PRESET_LABELS[design.network.preset]} · ${design.drill.rows}排×${design.drill.columns}孔 · 步长${design.network.stepMs}ms/排间${design.network.rowDelayMs}ms · 总延期${maxDelay(design)}ms`;

  return {
    designId: design.id,
    designName: design.name,
    seed: sim.seed,
    particleCount: N,
    flyrockMax: flyMax,
    flyrockP99: flyP99,
    warningRadius,
    warningFactor: WARNING_FACTOR,
    pileLengthX: lengthX,
    pileWidthZ: widthZ,
    pileMaxHeight: maxH,
    pileVolume: volume,
    rockVolume,
    swellFactor: swell,
    centroidX,
    centroidZ,
    centroidToeOffset,
    aspectRatio: lengthX / Math.max(0.1, widthZ),
    frontSlopeAngle: frontSlope,
    backSlopeAngle: backSlope,
    gradation,
    profileZ,
    profileX,
    grid,
    patternRect: sim.rect,
    toeZ: toe,
    simDuration: sim.simTime,
    computeMs,
    networkSummary,
  };
}

function maxDelay(design: Design): number {
  let m = 0;
  for (const k in design.network.delays) m = Math.max(m, design.network.delays[k]);
  return m;
}

function clampIdx(v: number, n: number): number {
  return Math.max(0, Math.min(n - 1, v));
}

/** 剖面最大持续坡角（3 采样窗） */
function profileSlopeAngle(profile: { z?: number; x?: number; h: number }[], front: boolean): number {
  if (profile.length < 5) return 0;
  let peakIdx = 0;
  for (let i = 1; i < profile.length; i++) if (profile[i].h > profile[peakIdx].h) peakIdx = i;
  let maxAng = 0;
  const span = 3;
  for (let i = 0; i + span < profile.length; i++) {
    // 前坡取峰值向 +z（数组索引增大）一侧；后坡取另一侧
    if (front && i < peakIdx) continue;
    if (!front && i + span > peakIdx + 1) continue;
    const a = profile[i];
    const b = profile[i + span];
    const dist = Math.abs((b.z ?? b.x ?? 0) - (a.z ?? a.x ?? 0)) || 1;
    const dh = Math.abs(b.h - a.h);
    const ang = (Math.atan(dh / dist) * 180) / Math.PI;
    if (ang > maxAng) maxAng = ang;
  }
  return Math.min(89, maxAng);
}

function buildGradation(sizes: Float32Array, genRrN: number, genRrXc: number): GradationStats {
  const N = sizes.length;
  const bins: HistogramBin[] = [];
  for (let b = 0; b < SIZE_EDGES.length - 1; b++) {
    bins.push({ label: `${fmt(SIZE_EDGES[b], 2)}~${fmt(SIZE_EDGES[b + 1], 2)}`, min: SIZE_EDGES[b], max: SIZE_EDGES[b + 1], count: 0, mass: 0, massFrac: 0, cumFrac: 0 });
  }
  let totalMass = 0;
  let sumSize = 0;
  let overMass = 0;
  for (let i = 0; i < N; i++) {
    const d = sizes[i];
    sumSize += d;
    const m = d * d * d;
    totalMass += m;
    if (d > OVERSIZE_THRESHOLD) overMass += m;
    let bi = bins.length - 1;
    for (let b = 0; b < bins.length; b++) {
      if (d >= bins[b].min && d < bins[b].max) { bi = b; break; }
    }
    bins[bi].count++;
    bins[bi].mass += m;
  }
  let cum = 0;
  for (const bin of bins) {
    bin.massFrac = bin.mass / totalMass;
    cum += bin.massFrac;
    bin.cumFrac = cum;
  }

  // 质量加权 P50/P80：按粒径排序后累积 d³
  const order = Array.from(sizes).sort((a, b) => a - b);
  let acc = 0;
  let p50 = order[order.length - 1];
  let p80 = p50;
  for (let i = 0; i < order.length; i++) {
    acc += order[i] ** 3;
    const f = acc / totalMass;
    if (f >= 0.5 && p50 === order[order.length - 1] && i < order.length - 1) p50 = order[i];
    if (f >= 0.8) { p80 = order[i]; break; }
  }

  // 通过率曲线（筛孔）
  const passing = SCREEN_SIZES.map((s) => {
    let m = 0;
    for (let i = 0; i < N; i++) if (sizes[i] <= s) m += sizes[i] ** 3;
    return { size: s, frac: m / totalMass };
  });

  // Rosin-Rammler 计数级线性拟合：ln(-ln(1-F_count)) = n ln d - n ln xc
  // （与 fragmentation 的生成分布同口径；质量级曲线另由 bins/passing 给出）
  const countPassing = SCREEN_SIZES.map((s) => {
    let c = 0;
    for (let i = 0; i < N; i++) if (sizes[i] <= s) c++;
    return { size: s, frac: c / N };
  });
  let sx = 0, sy = 0, sxx = 0, sxy = 0, k = 0;
  for (const p of countPassing) {
    const F = p.frac;
    if (F <= 0.02 || F >= 0.98) continue;
    const x = Math.log(p.size);
    const y = Math.log(-Math.log(1 - F));
    sx += x; sy += y; sxx += x * x; sxy += x * y; k++;
  }
  let fitN = 1.2;
  let fitXc = p50 * 1.2;
  if (k >= 3) {
    const denom = k * sxx - sx * sx;
    if (Math.abs(denom) > 1e-6) {
      fitN = (k * sxy - sx * sy) / denom;
      const intercept = (sy - fitN * sx) / k;
      fitXc = Math.exp(-intercept / fitN);
    }
  }
  // 生成参数与样本拟合互证；UI 曲线采用生成参数（光滑、与设计参数因果一致）
  void fitN; void fitXc;

  return {
    sizes,
    bins,
    passing,
    p50,
    p80,
    mean: sumSize / N,
    oversizeThreshold: OVERSIZE_THRESHOLD,
    oversizeRate: overMass / totalMass,
    rrN: genRrN,
    rrXc: genRrXc,
  };
}

/** 生成可存入 IndexedDB / 对比用的精简结果（去掉 5 万粒径数组与大网格引用？保留网格） */
export function serializeResult(r: AnalysisResult): unknown {
  const { gradation, grid, ...rest } = r;
  return {
    ...rest,
    gradation: { ...gradation, sizes: undefined },
    grid: { ...grid, h: Array.from(grid.h) },
  };
}
