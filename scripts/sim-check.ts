/* 无头校验：四个测试台阶跑 5 万岩块 + 延时敏感性 + 性能基线
   运行：npm run bench （esbuild 打包后由 node 执行） */
import { seedDesigns } from '../src/core/design';
import { runSync, withNetworkOverrides } from '../src/core/runner';
import type { Design } from '../src/core/types';

function fmt(n: number, d = 1) {
  return n.toFixed(d);
}

function asciiHeatmap(d: Design, r: ReturnType<typeof runSync>['result'], cols = 72, rows = 22) {
  const h = r.heatmap;
  // 按有堆积的范围裁剪
  let ix0 = h.nx, ix1 = 0, iz0 = h.nz, iz1 = 0, max = 0;
  for (let iz = 0; iz < h.nz; iz++) for (let ix = 0; ix < h.nx; ix++) {
    const v = h.data[iz * h.nx + ix];
    if (v > 0.15) { ix0 = Math.min(ix0, ix); ix1 = Math.max(ix1, ix); iz0 = Math.min(iz0, iz); iz1 = Math.max(iz1, iz); }
    if (v > max) max = v;
  }
  if (ix1 < ix0) return '(无堆积)';
  const chars = ' .:-=+*#%@';
  const out: string[] = [];
  for (let ry = 0; ry < rows; ry++) {
    let line = '';
    const iz = Math.floor(iz0 + ((ry + 0.5) / rows) * (iz1 - iz0 + 1));
    for (let rx = 0; rx < cols; rx++) {
      const ix = Math.floor(ix0 + ((rx + 0.5) / cols) * (ix1 - ix0 + 1));
      const v = h.data[Math.min(h.nz - 1, iz) * h.nx + Math.min(h.nx - 1, ix)];
      const t = Math.min(1, v / Math.max(1, max * 0.9));
      line += chars[Math.min(chars.length - 1, Math.floor(t * chars.length))];
    }
    out.push(line);
  }
  return out.join('\n') + `\n  (x→ 堆高 max=${fmt(max, 2)}m, 裁剪 ix[${ix0},${ix1}] iz[${iz0},${iz1}])`;
}

function show(title: string, d: Design, rockCount = 50000) {
  const t0 = performance.now();
  const { result } = runSync(d, rockCount);
  const ms = performance.now() - t0;
  const m = result.metrics;
  console.log(`\n=== ${title} ===  耗时 ${fmt(ms, 0)}ms (${rockCount} 块)`);
  console.log(
    `网路分 ${m.sequenceScore} | 飞石max ${m.flyrockMaxDist}m (超趾 ${m.flyrockFromToe}) | 警戒R ${m.safetyRadius}m`,
  );
  console.log(
    `爆堆 X长 ${m.pileLengthX}m Z宽 ${m.pileWidthZ}m 最高 ${m.pileMaxHeight}m 中心Z ${m.pileCenterZ} | 松散 ${m.swellFactor}`,
  );
  console.log(
    `d10 ${m.d10} d50 ${m.d50} d80 ${m.d80} mm | 大块率 ${m.boulderRatio}% | 装载 ${m.loadingScore} 形态 ${m.shapeScore}`,
  );
  console.log('块度bin:', result.sizeBins.map((b) => `${b.label}:${b.count}`).join('  '));
  console.log(asciiHeatmap(d, result));
  return result;
}

const seeds = seedDesigns();
console.log('########## 四个内置测试台阶（50000 岩块）##########');
for (const d of seeds) show(d.name, d);

console.log('\n########## 延时敏感性（TB-01 几何/岩性不变，改网路）##########');
const tb1 = seeds[0];
const patternDepth = tb1.holes.frontBurden + (tb1.holes.rows - 1) * tb1.holes.rowSpacing + tb1.holes.rowSpacing * 0.5;
const variants: [string, Design][] = [
  ['齐发 simultaneous', withNetworkOverrides(tb1, { pattern: 'simultaneous', rowDelayMs: 0, holeDelayMs: 0 })],
  ['逐排 15ms', withNetworkOverrides(tb1, { pattern: 'row', rowDelayMs: 15, holeDelayMs: 0 })],
  ['逐排 25ms', withNetworkOverrides(tb1, { pattern: 'row', rowDelayMs: 25, holeDelayMs: 0 })],
  ['逐排 42ms', withNetworkOverrides(tb1, { pattern: 'row', rowDelayMs: 42, holeDelayMs: 0 })],
  ['逐排 70ms', withNetworkOverrides(tb1, { pattern: 'row', rowDelayMs: 70, holeDelayMs: 0 })],
  ['逐排 110ms', withNetworkOverrides(tb1, { pattern: 'row', rowDelayMs: 110, holeDelayMs: 0 })],
  ['斜线波 +x (42/25)', withNetworkOverrides(tb1, { pattern: 'diagonal', rowDelayMs: 42, holeDelayMs: 25, waveDir: 1 })],
  ['斜线波 -x (42/25)', withNetworkOverrides(tb1, { pattern: 'diagonal', rowDelayMs: 42, holeDelayMs: 25, waveDir: -1 })],
];
const rows: string[] = [];
for (const [name, d] of variants) {
  const { result } = runSync(d, 50000);
  const m = result.metrics;
  let cx = 0;
  if (result.landingXZ) {
    for (let i = 0; i < result.rockCount; i++) cx += result.landingXZ[i * 2];
    cx /= result.rockCount;
  }
  rows.push(
    `${name.padEnd(22)} seq=${String(m.sequenceScore).padStart(3)} wR=${fmt(m.pileWidthZ / patternDepth, 2).padStart(5)} 宽Z=${String(m.pileWidthZ).padStart(6)} 长X=${String(m.pileLengthX).padStart(6)} 峰=${String(m.pileMaxHeight).padStart(5)} 心X=${fmt(cx, 1).padStart(6)} 心Z=${String(m.pileCenterZ).padStart(6)} 飞石=${String(m.flyrockMaxDist).padStart(6)} 大块=${String(m.boulderRatio).padStart(5)} 装=${m.loadingScore} 形=${m.shapeScore}`,
  );
}
console.log(rows.join('\n'));

console.log('\n########## 性能基线：50000 岩块固定步耗时 ##########');
const { BlastEngine } = await import('../src/core/engine');
const eng = new BlastEngine(tb1, 50000);
for (let s = 0; s < 90; s++) eng.step(1 / 60); // 预热 + 进入高峰
const tA = performance.now();
for (let s = 0; s < 120; s++) eng.step(1 / 60); // 高峰段
const tB = performance.now();
const stepMs = (tB - tA) / 120;
const active = eng.state.reduce((a: number, v: number) => a + (v === 1 ? 1 : 0), 0);
console.log(`高峰段平均每步 ${fmt(stepMs, 2)}ms（当前运动中 ${active} 块，已沉降 ${eng.settleCount}）`);
const eng2 = new BlastEngine(tb1, 50000);
const tC = performance.now();
eng2.runToCompletion(2400);
console.log(`完整跑完 ${eng2.N} 块用时 ${fmt(performance.now() - tC, 0)}ms，finished=${eng2.finished}，t=${fmt(eng2.t, 1)}s`);
console.log(`帧预算参考：30fps=33ms/帧；物理2步≈${fmt(stepMs * 2, 1)}ms，余量给矩阵构建+WebGPU绘制+UI`);
