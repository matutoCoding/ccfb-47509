// 爆堆分析：块度分布 / 剖面 / 热力图 / 飞石 / 评分 / 结论
import type { Design, SimResult, SimMetrics, SizeBin, ProfilePoint, PileHeatmap } from './types';
import { BlastEngine, CELL } from './engine';
import { faceRun } from './design';
import { evaluateNetwork } from './network-model';
import { clamp } from './mathx';

const BIN_EDGES_MM = [0, 100, 200, 300, 500, 800, 1200, 2000];
const BIN_LABELS = ['<100', '100–200', '200–300', '300–500', '500–800', '800–1200', '>1200'];

export function countBeyondRadius(r: SimResult, radius: number): number {
  if (!r.rockMaxD) return 0;
  let n = 0;
  for (let i = 0; i < r.rockMaxD.length; i++) if (r.rockMaxD[i] > radius) n++;
  return n;
}

export function buildResult(design: Design, eng: BlastEngine): SimResult {
  const N = eng.N;
  const H = design.bench.height;
  const run = faceRun(design.bench);
  const net = evaluateNetwork(design, eng.holes);

  // ---- 块度直方图 ----
  const bins: SizeBin[] = BIN_LABELS.map((label, i) => ({
    label, minMm: BIN_EDGES_MM[i], maxMm: BIN_EDGES_MM[i + 1], count: 0, volume: 0,
  }));
  const diams: number[] = new Array(N);
  let fineCount = 0;
  for (let i = 0; i < N; i++) {
    const mm = eng.sizeMm[i];
    diams[i] = mm;
    let bi = bins.length - 1;
    for (let k = 0; k < bins.length; k++) {
      if (mm >= bins[k].minMm && mm < bins[k].maxMm) { bi = k; break; }
    }
    bins[bi].count++;
    bins[bi].volume += 4.2 * Math.pow(eng.rad[i], 3);
    if (mm < 100) fineCount++;
  }
  diams.sort((a, b) => a - b);
  const quantile = (q: number) => diams[clamp(Math.floor(q * N), 0, N - 1)];
  const d10 = quantile(0.1), d50 = quantile(0.5), d80 = quantile(0.8);
  const meanSize = diams.reduce((a, c) => a + c, 0) / N;
  const boulderCount = bins[5].count + bins[6].count; // >800mm
  const boulderRatio = (boulderCount / N) * 100;
  const finePct = (fineCount / N) * 100;

  const cumSizes = [100, 200, 300, 500, 800, 1200, 1600];
  const sizeCum = cumSizes.map((s) => ({
    sizeMm: s,
    passPct: (diams.filter((d) => d <= s).length / N) * 100,
  }));

  // ---- 爆堆网格统计 ----
  const p = eng.pile;
  const cell = 1;
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  let wSum = 0, cxSum = 0, czSum = 0, pileVol = 0, pileMax = 0;
  const TH = 0.12;
  for (let iz = 0; iz < eng.nz; iz++) {
    for (let ix = 0; ix < eng.nx; ix++) {
      const h = p[iz * eng.nx + ix];
      if (h <= 0) continue;
      const x = eng.gx0 + (ix + 0.5) * cell;
      const z = eng.gz0 + (iz + 0.5) * cell;
      pileVol += h * cell * cell;
      if (h > pileMax) pileMax = h;
      if (h > TH) {
        if (x < xMin) xMin = x; if (x > xMax) xMax = x;
        if (z < zMin) zMin = z; if (z > zMax) zMax = z;
        const w = h * h;
        wSum += w; cxSum += x * w; czSum += z * w;
      }
    }
  }
  if (!isFinite(xMin)) { xMin = xMax = eng.centerX; zMin = zMax = eng.centerZ; }
  const pileLengthX = xMax - xMin;
  const pileWidthZ = zMax - zMin;
  const pileCenterX = wSum > 0 ? cxSum / wSum : eng.centerX;
  const pileCenterZ = wSum > 0 ? czSum / wSum : eng.centerZ;

  // ---- 沿 z 剖面（取 x 方向包络）+ 岩块计数 ----
  const zLo = eng.gz0;
  const zHi = run + 58;
  const NB = 56;
  const profile: ProfilePoint[] = [];
  const landZCounts = new Array(NB).fill(0);
  for (let b = 0; b < NB; b++) {
    const zc = zLo + ((b + 0.5) / NB) * (zHi - zLo);
    const iz = clamp(Math.round((zc - eng.gz0) / CELL - 0.5), 0, eng.nz - 1);
    let maxThick = 0;
    for (let ix = 0; ix < eng.nx; ix++) maxThick = Math.max(maxThick, p[iz * eng.nx + ix]);
    let cnt = 0;
    for (let i = 0; i < N; i++) if (Math.abs(eng.landZ[i] - zc) < (zHi - zLo) / NB / 2) cnt++;
    landZCounts[b] = cnt;
    const terrainY = zc <= 0 ? H : zc >= run ? 0 : H - (zc / run) * H;
    profile.push({ z: Math.round(zc * 10) / 10, surfaceY: terrainY + maxThick, pileThick: maxThick, count: cnt });
  }

  const heatmap: PileHeatmap = {
    xMin: eng.gx0, zMin: eng.gz0, cell: CELL, nx: eng.nx, nz: eng.nz,
    data: Array.from(p),
  };

  // ---- 飞石 ----
  let flyFromToe = 0;
  const L2 = design.bench.crestLength / 2;
  for (let i = 0; i < N; i++) {
    const x = eng.landX[i], z = eng.landZ[i];
    const cx = clamp(x, -L2, L2);
    const dToe = Math.hypot(x - cx, z - run);
    if (dToe > flyFromToe) flyFromToe = dToe;
  }
  const safetyFactor = design.sim.safetyFactor ?? 1.3;
  const safetyRadius = Math.max(20, Math.ceil((eng.flyMax * safetyFactor) / 5) * 5);
  const warningRadius = safetyRadius;
  let beyond = 0;
  for (let i = 0; i < N; i++) if (eng.rockMaxD[i] > warningRadius) beyond++;

  // ---- 评分 ----
  const sizeScore = clamp(
    100 - 1.15 * boulderRatio - 38 * Math.abs(Math.log(d50 / 350)) - 0.22 * finePct,
    5, 100,
  );
  const patternDepth = design.holes.frontBurden + (design.holes.rows - 1) * design.holes.rowSpacing + design.holes.rowSpacing * 0.5;
  const wRatio = pileWidthZ / Math.max(1, patternDepth);
  // 标定区间：良好爆堆 wRatio≈2.6~3.4（推进方向适度抛散）
  const wScore = clamp(100 - 16 * Math.abs(wRatio - 3.0), 10, 100);
  const hRatio = pileMax / H;
  const hScore = clamp(100 - 30 * Math.abs(hRatio - 0.9), 10, 100);
  const flyScore = clamp(100 - Math.max(0, eng.flyMax - 55) * 0.9, 15, 100);
  const shapeScore = Math.round(clamp(0.42 * wScore + 0.34 * hScore + 0.24 * flyScore, 0, 100));
  const loadingScore = Math.round(clamp(0.62 * sizeScore + 0.38 * shapeScore, 0, 100));
  const sequenceScore = net.score;

  const metrics: SimMetrics = {
    rockCount: N,
    settledCount: eng.settleCount,
    durationS: Math.round(eng.t * 100) / 100,
    networkSpanMs: net.spanMs,
    flyrockMaxDist: Math.round(eng.flyMax * 10) / 10,
    flyrockFromToe: Math.round(flyFromToe * 10) / 10,
    safetyRadius,
    flyrockBeyond: beyond,
    pileLengthX: Math.round(pileLengthX * 10) / 10,
    pileWidthZ: Math.round(pileWidthZ * 10) / 10,
    pileMaxHeight: Math.round(pileMax * 100) / 100,
    pileCenterZ: Math.round(pileCenterZ * 10) / 10,
    d10: Math.round(d10), d50: Math.round(d50), d80: Math.round(d80),
    boulderRatio: Math.round(boulderRatio * 10) / 10,
    meanSizeMm: Math.round(meanSize),
    swellFactor: Math.round(clamp(1.42 + boulderRatio * 0.008 + finePct * 0.004, 1.3, 1.8) * 100) / 100,
    loadingScore, shapeScore, sequenceScore,
  };

  // ---- 飞石抽样点（最远 260 + 随机 340）----
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => eng.rockMaxD[b] - eng.rockMaxD[a]);
  const flyrockPoints: [number, number, number][] = [];
  for (let k = 0; k < Math.min(260, N); k++) {
    const i = order[k];
    flyrockPoints.push([Math.round(eng.landX[i] * 10) / 10, Math.round(eng.landZ[i] * 10) / 10, Math.round(eng.rockMaxD[i] * 10) / 10]);
  }
  const rng = new (class { private s = 12345; next() { this.s = (this.s * 1664525 + 1013904223) >>> 0; return this.s / 4294967296; } })();
  for (let k = 0; k < 340; k++) {
    const i = Math.floor(rng.next() * N);
    flyrockPoints.push([Math.round(eng.landX[i] * 10) / 10, Math.round(eng.landZ[i] * 10) / 10, Math.round(eng.rockMaxD[i] * 10) / 10]);
  }

  const verdict = buildVerdict(design, metrics, wRatio, hRatio);

  const result: SimResult = {
    ranAt: Date.now(),
    rockCount: N,
    delaySnapshot: eng.holes.map((h) => h.delayMs),
    metrics,
    sizeBins: bins,
    sizeCum,
    profile,
    heatmap,
    flyrockPoints,
    verdict,
    warningRadius,
    rockMaxD: eng.rockMaxD.slice(),
  };
  // 紧凑存储落点 xz（供分析页拖动警戒半径时实时统计越界数）
  const lx = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { lx[i * 2] = eng.landX[i]; lx[i * 2 + 1] = eng.landZ[i]; }
  result.landingXZ = lx;
  return result;
}

function buildVerdict(d: Design, m: SimMetrics, wRatio: number, hRatio: number): string[] {
  const v: string[] = [];
  const pat = d.network.pattern;
  if (m.sequenceScore < 55) {
    if (pat === 'simultaneous' || d.network.rowDelayMs <= 0) {
      v.push('当前网路接近齐发起爆：孔间应力与气体作用叠加，岩块整体鼓出，爆堆偏集中、大块比例上升，建议设置 25–60ms 排间延时。');
    } else if (d.network.rowDelayMs >= 90) {
      v.push(`排间延时 ${d.network.rowDelayMs}ms 偏大：前排岩块已落地堆积，后排失去序列耦合，爆堆离散、飞石距离增大，建议降至 30–60ms。`);
    } else {
      v.push('延时序列耦合质量偏低，建议采用排间 30–50ms、孔间 15–30ms 的斜线/逐排网路。');
    }
  } else {
    v.push(`起爆序列质量 ${m.sequenceScore} 分：延时梯度为后排创造了递进自由面，抛掷方向与破碎节奏协调。`);
  }
  if (m.boulderRatio > 10) {
    v.push(`大块率(>800mm) ${m.boulderRatio}% 偏高，硬岩/节理不发育或齐发约束是主因，可减小孔距排距、增加单耗或优化延时。`);
  } else if (m.boulderRatio < 3) {
    v.push(`大块率仅 ${m.boulderRatio}%，块度均匀，有利于电铲铲装与破碎站进料。`);
  }
  if (m.flyrockMaxDist > 60) {
    v.push(`飞石最大距离 ${m.flyrockMaxDist}m，超出常规控制预期，建议加大填塞、降低单孔药量或提高延时耦合，并按 ${m.safetyRadius}m 设置警戒。`);
  } else {
    v.push(`飞石最大距离 ${m.flyrockMaxDist}m，建议警戒半径 ${m.safetyRadius}m（安全系数 ${d.sim.safetyFactor ?? 1.3}）。`);
  }
  if (wRatio > 3.6) {
    v.push(`爆堆沿推进方向过宽（宽/孔网深≈${wRatio.toFixed(1)}），堆形偏散，铲装移位频繁、效率下降，可缩短排间延时或降低前排单耗。`);
  } else if (wRatio < 2.4) {
    v.push(`爆堆偏窄偏集中（宽/孔网深≈${wRatio.toFixed(1)}），堆峰高 ${m.pileMaxHeight}m，可能伴随大块与铲装死角，可适当加大排间延时。`);
  } else {
    v.push(`爆堆宽深比 ${wRatio.toFixed(1)}、最大堆高 ${m.pileMaxHeight}m，堆形舒展且有一定高度，利于电铲一次铲取。`);
  }
  v.push(`综合铲装效率评分 ${m.loadingScore}/100，爆堆形态评分 ${m.shapeScore}/100。`);
  return v;
}
