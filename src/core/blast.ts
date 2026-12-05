// 爆破抛掷模型（自研工程经验代理模型）
//
// 延时如何改变爆堆 —— 两条显式因果链：
// 1) 同步度 sync：与邻孔起爆时刻越接近（|Δt| 小），应力波叠加越强，
//    等效抛掷初速越高、方位发散角越大、边缘孔径向外抛越明显 → 飞石更远、爆堆更宽更散。
// 2) 自由面接力 steer：已起爆的邻孔（Δt>0）为当前孔提供新自由面/临空方向，
//    按距离、装药量与时间窗权重合成“ Relief 方向”，把当前孔岩块的主抛方向
//    朝先爆孔形成的槽穴偏转 → 起爆顺序/延时改变时，爆堆轴向与偏斜随之改变。
//    微差间隔落在 20~120ms 时接力最充分；间隔过大则协同衰减。
// 另：网路质量 q 进入块度分布（fragmentation.ts），好的微差增加碰撞二次破碎。
//
// 所有速度/角度均为标定后的经验量（m/s、弧度），配合重力积分与高度场堆积，
// 最终落地分布由完整弹道 + 碰撞 + 休止角松弛涌现，而非直接摆放。

import type { Design, HoleInfo } from './types';
import { clamp } from './math';
import { evaluateNetwork } from './network';

export interface HoleLaunchParams {
  holeIndex: number;
  /** 起爆时刻 s（仿真时钟 = 延时 ms / 1000） */
  tDet: number;
  /** 局部应力同步度归一值 0..1.4（邻孔时间接近程度，驱动抛速叠加） */
  syncN: number;
  /** 大组同爆发散度 0..1.4（与该孔同一延时起爆的孔数占比，驱动方位发散/外抛） */
  wideN: number;
  /** 接力方向（xz 平面单位向量，x/z 分量），无接力时为 0 */
  steerX: number;
  steerZ: number;
  /** 接力偏转权重 0..0.65 */
  steerStrength: number;
  /** 该孔岩块基准抛速 m/s */
  vBase: number;
  /** 网路质量 0..1 */
  quality: number;
}

export function computeHoleLaunchParams(design: Design, holes: HoleInfo[]): HoleLaunchParams[] {
  const d = design.drill;
  const influenceR = Math.max(d.rowSpacing, d.holeSpacing) * 2.3;
  const net = evaluateNetwork(d.rows, d.columns, design.network.delays);
  const q = net.quality;
  const f = design.lithology.hardness;
  const hardnessFactor = clamp(0.78 + 0.05 * f, 0.8, 1.7);

  // 同一延时起爆的孔组大小（齐发=全部；排间=每排；逐孔=1）
  const groupCount = new Map<number, number>();
  for (const h of holes) groupCount.set(h.delayMs, (groupCount.get(h.delayMs) ?? 0) + 1);
  const totalHoles = holes.length;

  return holes.map((h, i) => {
    let sync = 0;
    let sx = 0;
    let sz = 0;
    for (let j = 0; j < holes.length; j++) {
      if (j === i) continue;
      const o = holes[j];
      const dist = Math.hypot(o.x - h.x, o.z - h.z);
      if (dist > influenceR) continue;
      const w = (o.charge / h.charge) * Math.exp(-dist / influenceR);
      const dtSec = (h.delayMs - o.delayMs) / 1000; // >0：邻孔先爆
      // 同步叠加：时间差越小越强（时间常数 25ms）
      sync += w * Math.exp(-Math.abs(dtSec) / 0.025);
      if (dtSec > 0.004) {
        // 自由面接力权重：20ms 起充分，~80ms 峰值附近，长间隔衰减
        const g = clamp(dtSec / 0.02, 0, 1) * Math.exp(-dtSec / 0.35);
        const w2 = w * g;
        const inv = 1 / (dist || 1);
        sx += w2 * (o.x - h.x) * inv;
        sz += w2 * (o.z - h.z) * inv;
      }
    }
    const sl = Math.hypot(sx, sz);
    let steerX = 0;
    let steerZ = 0;
    let strength = 0;
    if (sl > 1e-4) {
      steerX = sx / sl;
      steerZ = sz / sl;
      strength = clamp(sl * 0.55, 0, 0.65);
    }
    const syncN = clamp(sync / 3.2, 0, 1.4);
    const groupSize = groupCount.get(h.delayMs) ?? 1;
    const wideN = clamp((groupSize - 1) / (totalHoles * 0.45), 0, 1.4);
    const powderFactor = h.charge / (d.rowSpacing * d.holeSpacing * h.depth); // kg/m³
    // 基准抛速：炸药单耗主导，岩性硬度提升抛出能耗（需要更高能量才能破碎抛出）
    let vBase = (7.2 + 10.8 * powderFactor) * hardnessFactor;
    vBase *= 1 + 0.1 * clamp(syncN, 0, 1) + 0.06 * wideN; // 应力波叠加/同组能量
    vBase *= 1 + 0.16 * strength * q; // 良好接力的定向推进
    return { holeIndex: i, tDet: h.delayMs / 1000, syncN, wideN, steerX, steerZ, steerStrength: strength, vBase, quality: q };
  });
}

/** 由大组同爆发散度给出方位发散角标准差（弧度）：齐发宽散、逐孔收敛 */
export function azimuthSpread(wideN: number): number {
  return ((15 + 24 * clamp(wideN, 0, 1)) * Math.PI) / 180;
}

/** 高斯近似随机数（3 个均匀分布求和） */
export function gaussianish(rng: () => number): number {
  return (rng() + rng() + rng() - 1.5) * 0.8165; // 近似标准正态
}
