// 无头运行器：对比页/分析页对任意设计跑完整仿真并产出分析结果。
// 分块让出主线程并上报进度；与交互式仿真共用 Simulation 同一套物理。

import type { Design, SimRun } from './types';
import { Simulation, PHYS_DT } from './simulation';
import { analyzeSimulation } from './analysis';
import { hashString } from './math';

export interface RunProgress {
  phase: 'build' | 'sim' | 'analyze';
  /** 0~1 */
  ratio: number;
  simTime: number;
  settled: number;
  total: number;
}

const yieldToUI = () => new Promise<void>((r) => setTimeout(r, 0));

export async function runDesignHeadless(
  design: Design,
  onProgress?: (p: RunProgress) => void,
  seedOverride?: number,
): Promise<SimRun> {
  const t0 = performance.now();
  const seed = seedOverride ?? hashString(design.id + ':' + design.network.preset + ':' + JSON.stringify(design.network.delays));
  onProgress?.({ phase: 'build', ratio: 0.02, simTime: 0, settled: 0, total: 50000 });
  await yieldToUI();

  const sim = new Simulation(design, seed);
  const totalParticles = sim.N;

  let guard = 0;
  const maxSteps = 3600; // 30s 仿真时钟上限（1/120 步长）
  while (!sim.finished && guard < maxSteps) {
    sim.update(PHYS_DT);
    guard++;
    if (guard % 240 === 0) {
      onProgress?.({
        phase: 'sim',
        ratio: 0.05 + 0.8 * Math.min(1, sim.simTime / 8),
        simTime: sim.simTime,
        settled: sim.settledCount,
        total: totalParticles,
      });
      await yieldToUI();
    }
  }
  // 收尾：全网格收敛松弛到休止角，再贴合岩块
  const relaxPasses = sim.stabilizePile();
  sim.regroundSettled();
  onProgress?.({ phase: 'analyze', ratio: 0.92, simTime: sim.simTime, settled: sim.settledCount, total: totalParticles });
  await yieldToUI();

  const computeMs = performance.now() - t0;
  const result = analyzeSimulation(sim, design, computeMs);
  result.relaxPasses = relaxPasses;
  onProgress?.({ phase: 'analyze', ratio: 1, simTime: sim.simTime, settled: sim.settledCount, total: totalParticles });

  return { design, seed, sim, result, finishedAt: Date.now() };
}

/** 结果缓存（同一设计签名在会话内复用） */
const runCache = new Map<string, SimRun>();

export function designSignature(d: Design): string {
  return [
    d.id,
    d.updatedAt,
    d.bench.height, d.bench.faceAngle, JSON.stringify(d.bench.freeFaces), d.bench.sideEdgeX,
    d.lithology.hardness, d.lithology.jointSpacing, d.lithology.jointDevelopment,
    d.drill.rows, d.drill.columns, d.drill.rowSpacing, d.drill.holeSpacing,
    d.drill.subdrill, d.drill.chargePerHole, d.drill.xOffset,
    JSON.stringify(d.network.delays),
  ].join('|');
}

export async function getOrRunDesign(design: Design, onProgress?: (p: RunProgress) => void, force = false): Promise<SimRun> {
  const key = designSignature(design);
  if (!force && runCache.has(key)) return runCache.get(key)!;
  const run = await runDesignHeadless(design, onProgress);
  runCache.set(key, run);
  return run;
}

export function clearRunCache(): void {
  runCache.clear();
}
