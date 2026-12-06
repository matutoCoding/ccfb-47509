// 起爆网路 -> 抛掷耦合模型
// 思路（简化的工程经验模型，非严格流体力学）：
//  1) 同排同时响 -> 协调的条形药包，形成整体推墙；
//  2) 前排先响、排间延时落在 18~85ms 窗口 -> 为后排创造新的自由面/补偿空间，
//     后排岩块获得更强的朝正面(+z)定向抛掷，破碎更均匀；
//  3) 相邻孔近乎齐发(跨排 Δ≈0) -> 约束增强、鼓包抬高，岩块更集中、大块偏多；
//  4) 延时差过大(>90ms) -> 先后作用失去耦合，抛掷方向离散、上抛比例增加，
//     爆堆出现离散 lobe 与更远飞石；
//  5) 沿 x 的延时梯度（斜线/波浪起爆）-> 后响孔朝向先响孔已打开的侧向自由面
//     偏抛，爆堆质心沿起爆反方向偏移。
import type { Design, Hole } from './types';
import { buildHoles, computeDelays } from './design';
import { clamp, smoothstep } from './mathx';

export interface HoleCoupling {
  holeId: number;
  /** 跨排近齐发程度 0~1 */
  crossSyncN: number;
  /** 邻孔近齐发总程度 0~1 */
  syncN: number;
  /** 前排/邻孔先响形成自由面的缓解程度 0~1 */
  reliefN: number;
  /** 延时差过大导致的失耦/离散程度 0~1 */
  chaosN: number;
  /** 该孔的序列破碎质量 0~1（用于块度分布修正与评分） */
  seqH: number;
  /** 沿 x 的侧向偏抛强度（负=偏向 -x） */
  waveBiasX: number;
  /** 正面定向增强（加到水平方向权重） */
  frontBoost: number;
  /** 抛射角修正（弧度，正=更陡上抛） */
  thetaDelta: number;
  /** 初速乘子 */
  speedMul: number;
  /** 方向离散度增量 */
  jitterAdd: number;
}

export interface NetworkEvaluation {
  holes: Hole[];
  couplings: HoleCoupling[];
  /** 网路序列质量分 0~100 */
  score: number;
  spanMs: number;
}

const SYNC_WIN_MS = 10;
const RELIEF_TAU_MS = 45;
const SWEET_LO = 18;
const SWEET_HI = 85;
const CHAOS_START = 55;
const CHAOS_END = 160;

/** 生成带延时的孔网（仿真与分析共用） */
export function resolveHoles(design: Design): Hole[] {
  const built = buildHoles(design.bench, design.holes);
  const delays = computeDelays(design.network, built.holes, design.holes.cols);
  for (const h of built.holes) h.delayMs = delays[h.id] ?? 0;
  return built.holes;
}

export function evaluateNetwork(design: Design, holes?: Hole[]): NetworkEvaluation {
  const hs = holes ?? resolveHoles(design);
  const P = design.holes;
  const nearR = Math.max(P.spacing, P.rowSpacing) * 1.7;
  const n = hs.length;
  const couplings: HoleCoupling[] = new Array(n);

  let seqSum = 0;
  let span = 0;
  for (const h of hs) span = Math.max(span, h.delayMs);

  for (const h of hs) {
    let sync = 0;
    let relief = 0;
    let sweet = 0;
    let maxEarlierGap = 0;
    let crossSync = 0;

    for (const j of hs) {
      if (j.id === h.id) continue;
      const dist = Math.hypot(h.x - j.x, h.z - j.z);
      if (dist > nearR) continue;
      const w = clamp(nearR / Math.max(dist, 0.5), 0.35, 1);
      const delta = h.delayMs - j.delayMs; // >0：j 先响
      if (Math.abs(delta) <= SYNC_WIN_MS) {
        sync += w;
        if (j.row !== h.row) crossSync += w;
      }
      if (delta > 0) {
        maxEarlierGap = Math.max(maxEarlierGap, delta);
        // 前排（row 更小、更靠近坡顶/正面）先响贡献最大
        const frontW = j.row < h.row ? 1.15 : j.row === h.row ? 0.45 : 0.25;
        relief += w * frontW * Math.exp(-delta / RELIEF_TAU_MS);
        if (delta >= SWEET_LO && delta <= SWEET_HI) sweet += w;
      }
    }

    const syncN = clamp(sync / 2.0, 0, 1);
    const crossSyncN = clamp(crossSync / 1.6, 0, 1);
    const reliefN = clamp(relief / 2.4, 0, 1);
    const chaosN = smoothstep(CHAOS_START, CHAOS_END, maxEarlierGap);
    const sweetN = clamp(sweet / 1.2, 0, 1);

    // 沿 x 延时梯度（同排相邻孔差分），用于波浪侧向偏抛
    const left = hs.find((j) => j.row === h.row && j.col === h.col - 1);
    const right = hs.find((j) => j.row === h.row && j.col === h.col + 1);
    let dDx = 0; // ms / m，>0 表示延时随 +x 增大
    if (left && right) dDx = (right.delayMs - left.delayMs) / (2 * P.spacing);
    else if (right) dDx = (right.delayMs - h.delayMs) / P.spacing;
    else if (left) dDx = (h.delayMs - left.delayMs) / P.spacing;
    // 偏向先响一侧 = -sign(dDx)
    const waveBiasX = clamp(-dDx * 0.055, -0.85, 0.85);

    // 序列破碎质量：缓解+甜区好，跨排齐发与长失耦差
    const seqH = clamp(0.18 + 0.5 * reliefN + 0.32 * sweetN - 0.5 * crossSyncN - 0.35 * chaosN, 0.05, 1);
    seqSum += seqH;

    const frontBoost = clamp(0.25 + 0.62 * reliefN - 0.22 * crossSyncN + 0.1 * sweetN, 0.05, 1.1);
    const thetaDelta = ((crossSyncN * 16 + chaosN * 18 - reliefN * 8) * Math.PI) / 180;
    const speedMul = 1 + 0.1 * crossSyncN + 0.07 * reliefN - 0.05 * chaosN;
    const jitterAdd = 0.08 + 0.6 * chaosN + 0.1 * syncN;

    couplings[h.id] = {
      holeId: h.id, crossSyncN, syncN, reliefN, chaosN, seqH,
      waveBiasX, frontBoost, thetaDelta, speedMul, jitterAdd,
    };
  }

  const avgSeq = seqSum / n;
  // 全局网路分：平均单孔序列质量 + 跨度合理性（跨度 ~260ms 为佳）
  const spanScore = clamp(1 - Math.abs(span - 260) / 420, 0.25, 1);
  const score = Math.round(clamp(avgSeq * 78 + spanScore * 22, 0, 100));

  return { holes: hs, couplings, score, spanMs: Math.round(span * 10) / 10 };
}
