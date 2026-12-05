// 起爆网路：预设延时模式生成 + 顺序/质量指标

import type { NetworkConfig, NetworkPreset } from './types';

export function holeId(r: number, c: number): string {
  return `h${r}_${c}`;
}

/** 按预设生成每个孔的绝对延时(ms)。custom 时保留现有 delays。 */
export function generatePresetDelays(
  preset: NetworkPreset,
  rows: number,
  cols: number,
  opts: { stepMs: number; rowDelayMs: number; current?: Record<string, number> },
): Record<string, number> {
  const delays: Record<string, number> = {};
  const step = Math.max(1, opts.stepMs);
  const rowDelay = Math.max(0, opts.rowDelayMs);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = holeId(r, c);
      switch (preset) {
        case 'instant':
          delays[id] = 0;
          break;
        case 'seq-x':
          // 行优先逐孔：沿 x 方向逐孔，行之间自然形成间隔
          delays[id] = (r * cols + c) * step;
          break;
        case 'row-delay':
          // 排间延时：同排齐发，前排(r=0)先响，逐排向后
          delays[id] = r * rowDelay;
          break;
        case 'diagonal':
          // 斜线/V 形：(r+c) 同步梯度，形成斜向推进
          delays[id] = (r + c) * step;
          break;
        case 'custom':
          delays[id] = opts.current?.[id] ?? (r * cols + c) * step;
          break;
      }
    }
  }
  return delays;
}

export function makeNetwork(preset: NetworkPreset, rows: number, cols: number, stepMs = 25, rowDelayMs = 75): NetworkConfig {
  return {
    preset,
    stepMs,
    rowDelayMs,
    delays: generatePresetDelays(preset, rows, cols, { stepMs, rowDelayMs }),
  };
}

/** 孔的起爆顺序索引（按延时升序，平局按 row、col） */
export function orderKeys(rows: number, cols: number, delays: Record<string, number>): string[] {
  const keys: string[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) keys.push(holeId(r, c));
  keys.sort((a, b) => {
    const da = delays[a] ?? 0;
    const db = delays[b] ?? 0;
    if (da !== db) return da - db;
    const [ra, ca] = a.slice(1).split('_').map(Number);
    const [rb, cb] = b.slice(1).split('_').map(Number);
    return ra - rb || ca - cb;
  });
  return keys;
}

export interface NetworkQuality {
  /** 0~1，延时序列对破碎/抛掷协同的综合质量（用于块度模型） */
  quality: number;
  /** 相邻起爆孔的典型间隔 ms */
  medianGapMs: number;
  /** 是否近似齐发（多数孔延时差 < 8ms） */
  nearInstant: boolean;
  /** 总延期时长 ms */
  totalMs: number;
}

/**
 * 评估延时序列的工程质量（经验代理模型）：
 * - 理想孔间微差 20~120ms：应力波叠加与自由面接力最佳；
 * - 近似齐发：能量集中但无接力，飞石风险大、块度偏粗；
 * - 间隔过大(>300ms)：先后爆堆脱节，协同减弱。
 */
export function evaluateNetwork(rows: number, cols: number, delays: Record<string, number>): NetworkQuality {
  const keys = orderKeys(rows, cols, delays);
  const times = keys.map((k) => delays[k] ?? 0);
  const total = times.length ? times[times.length - 1] : 0;
  const nearInstant = times.every((t) => Math.abs(t) < 8);

  // 按“不同起爆时刻分组”计算组间微差（同排齐发属正常，不参与间隔惩罚）
  const groups = Array.from(new Set(times.map((t) => Math.round(t)))).sort((a, b) => a - b);
  const groupGaps: number[] = [];
  for (let i = 1; i < groups.length; i++) groupGaps.push(groups[i] - groups[i - 1]);
  groupGaps.sort((a, b) => a - b);
  const medianGap = groupGaps.length ? groupGaps[Math.floor(groupGaps.length / 2)] : 0;

  let q: number;
  if (groups.length <= 1) {
    q = 0.28; // 齐发：能量集中、无自由面接力
  } else if (medianGap >= 15 && medianGap <= 130) {
    q = 0.92; // 理想微差窗口
  } else if (medianGap < 15) {
    q = 0.55 + (medianGap / 15) * 0.3;
  } else if (medianGap <= 300) {
    q = 0.92 - ((medianGap - 130) / 170) * 0.35;
  } else {
    q = Math.max(0.35, 0.57 - (medianGap - 300) / 1000);
  }
  return { quality: Math.min(1, q), medianGapMs: medianGap, nearInstant, totalMs: total };
}

export const PRESET_LABELS: Record<NetworkPreset, string> = {
  instant: '齐发（瞬时同爆）',
  'seq-x': '逐孔微差（沿孔距方向）',
  'row-delay': '排间延时（逐排推进）',
  diagonal: '斜线/ V 形起爆',
  custom: '自定义延时',
};
