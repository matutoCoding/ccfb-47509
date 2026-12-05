// 岩块破碎生成：Rosin-Rammler 块度分布（受岩性/孔网/装药/延时质量影响），
// 5 万岩块的 SoA 数据与初始位置、抛掷初速、颜色、堆积体积标定。

import type { Design, HoleInfo } from './types';
import { mulberry32, clamp, TAU } from './math';
import { evaluateNetwork } from './network';
import { computeHoleLaunchParams, azimuthSpread, gaussianish } from './blast';
import { patternBounds, blastedRockVolume } from './geometry';

export const PARTICLE_COUNT = 50000;
/** 爆堆松散系数（高度场堆积体积相对原位体积的目标倍数，含孔隙） */
export const SWELL_FACTOR_TARGET = 1.42;

export interface FragmentField {
  count: number;
  seed: number;
  homeX: Float32Array;
  homeY: Float32Array;
  homeZ: Float32Array;
  /** 等效粒径（m） */
  size: Float32Array;
  /** 视觉半径（m） */
  radius: Float32Array;
  scaleX: Float32Array;
  scaleY: Float32Array;
  scaleZ: Float32Array;
  /** 线性 rgb，N*3 */
  color: Float32Array;
  /** 所属孔在 holes 数组中的索引 */
  holeOf: Int32Array;
  launchVX: Float32Array;
  launchVY: Float32Array;
  launchVZ: Float32Array;
  spinX: Float32Array;
  spinY: Float32Array;
  spinZ: Float32Array;
  /** 该岩块在高度场中沉积的松散体积 m³ */
  depositVol: Float32Array;
  /** 每孔对应的粒子区间 [start,end) */
  holeStart: Int32Array;
  holeEnd: Int32Array;
  /** 块度分布参数 */
  rrN: number;
  rrXc: number;
  networkQuality: number;
}

/** Rosin-Rammler 特征粒径 xc 与均匀性 n 的工程标定（计数级分布参数）。
 *  注：质量加权 P50 约为 xc·Γ 变换因子（n≈1.5 时约 1.9×xc），
 *  故 xc 取 0.15~0.45m 区间，使质量 P50 落在 0.25~1.0m 的真实台阶爆破范围。 */
export function fragmentationParams(design: Design, quality: number): { xc: number; n: number; pf: number } {
  const d = design.drill;
  const H = design.bench.height + d.subdrill;
  const pf = d.chargePerHole / (d.rowSpacing * d.holeSpacing * H);
  const f = design.lithology.hardness;
  const js = design.lithology.jointSpacing;
  const jd = design.lithology.jointDevelopment;

  // 硬岩、大节理间距 → 块度偏粗；高单耗、好微差、发育节理 → 偏细
  let xc =
    0.27 *
    Math.pow(f / 8, 0.5) *
    Math.pow(js / 1.6, 0.28) *
    Math.pow(0.34 / pf, 0.42) *
    (1.1 - 0.2 * quality) *
    (1 - 0.1 * jd);
  xc = clamp(xc, 0.08, 0.9);
  const n = clamp(1.05 + 0.55 * jd + 0.35 * quality - 0.12 * (f / 10), 0.65, 2.1);
  return { xc, n, pf };
}

export function buildFragmentField(design: Design, holes: HoleInfo[], seed: number): FragmentField {
  const N = PARTICLE_COUNT;
  const rng = mulberry32(seed);
  const net = evaluateNetwork(design.drill.rows, design.drill.columns, design.network.delays);
  const { xc, n } = fragmentationParams(design, net.quality);
  const launches = computeHoleLaunchParams(design, holes);
  const rect = patternBounds(holes, design.drill);
  const rockVolume = blastedRockVolume(design, holes);

  const homeX = new Float32Array(N);
  const homeY = new Float32Array(N);
  const homeZ = new Float32Array(N);
  const size = new Float32Array(N);
  const radius = new Float32Array(N);
  const scaleX = new Float32Array(N);
  const scaleY = new Float32Array(N);
  const scaleZ = new Float32Array(N);
  const color = new Float32Array(N * 3);
  const holeOf = new Int32Array(N);
  const launchVX = new Float32Array(N);
  const launchVY = new Float32Array(N);
  const launchVZ = new Float32Array(N);
  const spinX = new Float32Array(N);
  const spinY = new Float32Array(N);
  const spinZ = new Float32Array(N);
  const depositVol = new Float32Array(N);

  // 1) 全局 Rosin-Rammler 粒径采样：F(d)=1-exp(-(d/xc)^n)
  let sumD3 = 0;
  for (let i = 0; i < N; i++) {
    const u = Math.max(1e-6, rng());
    const d = xc * Math.pow(-Math.log(1 - u), 1 / n);
    const dc = clamp(d, 0.08, 2.2);
    size[i] = dc;
    sumD3 += dc * dc * dc;
  }
  // 体积标定：Σ d³*k = 目标松散体积
  const volPerD3 = (rockVolume * SWELL_FACTOR_TARGET) / sumD3;

  // 2) 粒子按孔均匀分配（每孔负担体积相同），确定性区间
  const Hcount = holes.length;
  const per = Math.floor(N / Hcount);
  const rem = N - per * Hcount;
  const holeStart = new Int32Array(Hcount);
  const holeEnd = new Int32Array(Hcount);
  let cursor = 0;
  for (let h = 0; h < Hcount; h++) {
    const cnt = per + (h < rem ? 1 : 0);
    holeStart[h] = cursor;
    holeEnd[h] = cursor + cnt;
    cursor += cnt;
  }

  const baseCol = design.lithology.color;

  // 3) 逐粒子：孔内原位位置 + 延时感知初速 + 外观
  for (let h = 0; h < Hcount; h++) {
    const hole = holes[h];
    const P = launches[h];
    const sigmaAz = azimuthSpread(P.wideN);
    const radW = 0.08 * clamp(P.wideN, 0, 1);
    const rx0 = rect.cx - hole.x;
    const rz0 = rect.cz - hole.z;
    const rl = Math.hypot(rx0, rz0) || 1;

    for (let i = holeStart[h]; i < holeEnd[h]; i++) {
      holeOf[i] = h;

      // 孔网负担单元内的原位坐标（岩块在爆破前嵌于岩体）
      homeX[i] = hole.x + (rng() * 2 - 1) * (design.drill.holeSpacing / 2) * 0.92;
      homeZ[i] = hole.z + (rng() * 2 - 1) * (design.drill.rowSpacing / 2) * 0.92;
      homeY[i] = hole.yBottom + rng() * (hole.yTop - hole.yBottom);

      const d = size[i];
      radius[i] = d * 0.5 * (0.82 + 0.36 * rng());
      scaleX[i] = 0.85 + 0.35 * rng();
      scaleY[i] = 0.72 + 0.42 * rng();
      scaleZ[i] = 0.85 + 0.35 * rng();

      // 颜色：岩性基色 + 明暗/冷暖扰动
      const lum = 0.72 + 0.5 * rng();
      const warm = (rng() - 0.5) * 0.08;
      color[i * 3 + 0] = clamp(baseCol[0] * lum + warm, 0, 1);
      color[i * 3 + 1] = clamp(baseCol[1] * lum + warm * 0.6, 0, 1);
      color[i * 3 + 2] = clamp(baseCol[2] * lum - warm * 0.4, 0, 1);

      // 水平主方向：主自由面(+z) 与先爆孔接力方向混合，再叠加同步外抛径向分量
      let dx = P.steerX * P.steerStrength;
      let dz = 1 - P.steerStrength + P.steerZ * P.steerStrength;
      dx += (rx0 / rl) * radW;
      dz += (rz0 / rl) * radW;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;
      const phi = Math.atan2(dx, dz) + gaussianish(rng) * sigmaAz;

      // 仰角 20°~46°
      const el = (20 + 26 * rng()) * (Math.PI / 180);
      const speed = P.vBase * (0.7 + 0.6 * rng());
      const ce = Math.cos(el);
      launchVX[i] = speed * ce * Math.sin(phi);
      launchVY[i] = speed * Math.sin(el);
      launchVZ[i] = speed * ce * Math.cos(phi);

      // 翻滚角速度（小岩块转得更快）
      const spinScale = clamp(0.35 / Math.max(radius[i], 0.08), 0.6, 2.4);
      spinX[i] = (rng() * 2 - 1) * 9 * spinScale;
      spinY[i] = (rng() * 2 - 1) * 9 * spinScale;
      spinZ[i] = (rng() * 2 - 1) * 9 * spinScale;

      depositVol[i] = d * d * d * volPerD3;
    }
  }

  return {
    count: N,
    seed,
    homeX, homeY, homeZ,
    size, radius, scaleX, scaleY, scaleZ,
    color, holeOf,
    launchVX, launchVY, launchVZ,
    spinX, spinY, spinZ,
    depositVol,
    holeStart, holeEnd,
    rrN: n,
    rrXc: xc,
    networkQuality: net.quality,
  };
}

/** 供 UI 显示的理论 RR 曲线点 */
export function rrCurvePoints(xc: number, n: number, count = 48): { d: number; f: number }[] {
  const pts: { d: number; f: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const d = 0.05 + (1.8 - 0.05) * (i / count);
    const f = 1 - Math.exp(-Math.pow(d / xc, n));
    pts.push({ d, f });
  }
  return pts;
}

export { TAU };
