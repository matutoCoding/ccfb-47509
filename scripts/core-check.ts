// 核心物理快速验证（不依赖浏览器）：跑内置方案，打印关键指标与延时差异
import { seedBenches, seedLithologies, seedDesigns } from '../src/core/seed';
import { runDesignHeadless } from '../src/core/runner';

const bs = seedBenches();
const ls = seedLithologies();
const ds = seedDesigns(bs, ls);
const ids = ['design-a-instant', 'design-a-seq', 'design-a-row', 'design-b-granite', 'design-c-sandstone', 'design-d-jointed-instant', 'design-d-jointed-seq'];

console.log('=== 核心仿真指标（50000 岩块/方案）===');
for (const id of ids) {
  const d = ds.find((x) => x.id === id)!;
  const run = await runDesignHeadless(d);
  const r = run.result;
  const g = r.gradation;
  console.log(
    JSON.stringify({
      id,
      computeMs: Math.round(r.computeMs),
      simDuration: +r.simDuration.toFixed(2),
      flyMax_m: +r.flyrockMax.toFixed(1),
      flyP99_m: +r.flyrockP99.toFixed(1),
      warnRadius_m: r.warningRadius,
      pileL_x_m: +r.pileLengthX.toFixed(1),
      pileW_z_m: +r.pileWidthZ.toFixed(1),
      pileH_max_m: +r.pileMaxHeight.toFixed(2),
      pileVol_m3: Math.round(r.pileVolume),
      swell: +r.swellFactor.toFixed(2),
      centroidX: +r.centroidX.toFixed(1),
      centroidZ: +r.centroidZ.toFixed(1),
      toeOffset_m: +r.centroidToeOffset.toFixed(1),
      frontSlope_deg: +r.frontSlopeAngle.toFixed(0),
      backSlope_deg: +r.backSlopeAngle.toFixed(0),
      p50_mm: Math.round(g.p50 * 1000),
      p80_mm: Math.round(g.p80 * 1000),
      oversize_pct: +(g.oversizeRate * 100).toFixed(1),
      rrN: +g.rrN.toFixed(2),
      rrXc_m: +g.rrXc.toFixed(2),
      settled: run.sim.settledCount,
    }),
  );
}

// 确定性检查
const d1 = ds.find((x) => x.id === 'design-a-seq')!;
const r1 = (await runDesignHeadless(d1)).result;
const r2 = (await runDesignHeadless(d1)).result;
console.log('determinism flyMax:', r1.flyrockMax.toFixed(4), r2.flyrockMax.toFixed(4), r1.flyrockMax === r2.flyrockMax ? 'OK' : 'MISMATCH');
