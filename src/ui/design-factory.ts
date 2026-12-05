// 由台阶 + 岩性生成默认爆破设计（孔网参数按台阶高度标定，保证首跑即合理）
import type { Bench, Lithology, Design, DrillConfig } from '../core/types';
import { makeNetwork } from '../core/network';

export function defaultDrill(bench: Bench): DrillConfig {
  const H = bench.height;
  const rowSpacing = Math.round(Math.min(4.2, Math.max(2.8, H * 0.26)) * 10) / 10;
  const holeSpacing = Math.round(rowSpacing * 0.95 * 10) / 10;
  const subdrill = Math.round(Math.min(1.8, Math.max(0.8, H * 0.1)) * 10) / 10;
  const rows = H >= 16 ? 4 : 3;
  const columns = bench.freeFaces.includes('right') || bench.freeFaces.includes('left') ? 6 : 8;
  const holeDiameter = H >= 15 ? 140 : 115;
  const depth = H + subdrill;
  // 目标炸药单耗 ~0.34 kg/m³
  const chargePerHole = Math.round(0.34 * rowSpacing * holeSpacing * depth);
  const stemLength = Math.round(rowSpacing * 1.1 * 10) / 10;
  return { rows, columns, rowSpacing, holeSpacing, holeDiameter, subdrill, chargePerHole, stemLength, xOffset: 0 };
}

export function createDesignFromBench(bench: Bench, litho: Lithology, name?: string): Design {
  const drill = defaultDrill(bench);
  const now = Date.now();
  const id = 'design-' + Math.random().toString(36).slice(2, 9);
  return {
    id,
    name: name ?? `${bench.name.replace(/^测试台阶[①②③④]\s*/, '')}·默认逐孔方案`,
    benchId: bench.id,
    lithologyId: litho.id,
    bench: structuredClone(bench),
    lithology: structuredClone(litho),
    drill,
    network: makeNetwork('seq-x', drill.rows, drill.columns, 25, 75),
    builtin: false,
    createdAt: now,
    updatedAt: now,
  };
}
