// 无头运行入口（对比页 / 延时敏感性实验 / Node 校验脚本共用）
import type { Design, SimResult } from './types';
import { BlastEngine } from './engine';
import { buildResult } from './analyze';

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export interface RunHandle {
  engine: BlastEngine;
  result: SimResult;
}

/** 同步跑完整仿真并产出结果（Node 脚本用） */
export function runSync(design: Design, rockCount?: number): RunHandle {
  const engine = new BlastEngine(design, rockCount);
  engine.runToCompletion(2400);
  const result = buildResult(design, engine);
  return { engine, result };
}

/** 异步跑（浏览器对比页用），定期让出主线程并回报进度 0~1 */
export async function runAsync(
  design: Design,
  rockCount?: number,
  onProgress?: (p: number, stage: string) => void,
): Promise<RunHandle> {
  onProgress?.(0.02, '生成岩块与起爆参数');
  await yieldToUi();
  const engine = new BlastEngine(design, rockCount);
  const dt = engine.dt;
  const maxSteps = 2400;
  let s = 0;
  while (!engine.finished && s < maxSteps) {
    engine.step(dt);
    s++;
    if (s % 200 === 0) {
      onProgress?.(0.05 + 0.85 * (s / maxSteps), `物理推进 ${Math.round((s / maxSteps) * 100)}%`);
      await yieldToUi();
    }
  }
  if (!engine.finished) {
    for (let i = 0; i < engine.N; i++) if (engine.state[i] !== 2) engine.settle(i);
    engine.finished = true;
  }
  onProgress?.(0.94, '统计爆堆与块度');
  await yieldToUi();
  const result = buildResult(design, engine);
  onProgress?.(1, '完成');
  return { engine, result };
}

/** 复制设计并覆盖网路参数（延时敏感性实验用，不落库） */
export function withNetworkOverrides(
  design: Design,
  overrides: Partial<Design['network']>,
): Design {
  const copy: Design = structuredClone(design);
  copy.network = { ...copy.network, ...overrides, customDelays: [] };
  copy.result = undefined;
  return copy;
}
