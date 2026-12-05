// 物理调试：飞行时长分布、起止 z、瞬settle 计数、堆剖面
import { seedBenches, seedLithologies, seedDesigns } from '../src/core/seed';
import { Simulation, PHYS_DT } from '../src/core/simulation';

const bs = seedBenches();
const ls = seedLithologies();
const ds = seedDesigns(bs, ls);
const d = ds.find((x) => x.id === 'design-a-seq')!;
const sim = new Simulation(d, 12345);
let steps = 0;
while (!sim.finished && steps < 4000) { sim.update(PHYS_DT); steps++; }
sim.regroundSettled();
const f = sim.field;
const N = sim.N;

const ages = Array.from(sim.age).sort((a, b) => a - b);
console.log('flight age s: p10', ages[Math.floor(N*0.1)].toFixed(3), 'p50', ages[N>>1].toFixed(3), 'p90', ages[Math.floor(N*0.9)].toFixed(3), 'p99', ages[Math.floor(N*0.99)].toFixed(3));
console.log('age<0.05s count:', ages.filter(a=>a<0.05).length, ' age<0.2:', ages.filter(a=>a<0.2).length, ' age>1.5:', ages.filter(a=>a>1.5).length);

// 每个孔区间的平均 homeZ / finalZ / 平均飞行龄
for (let h = 0; h < sim.holes.length; h++) {
  const s = f.holeStart[h], e = f.holeEnd[h];
  let hz=0, fz=0, ay=0, hy=0, n=0;
  for (let i=s;i<e;i++){ hz+=f.homeZ[i]; fz+=sim.pz[i]; ay+=sim.age[i]; hy+=f.homeY[i]; n++; }
  if (h % 4 === 0 || h === sim.holes.length-1)
    console.log(`hole ${h} r${sim.holes[h].row} c${sim.holes[h].col} t=${sim.holes[h].delayMs}ms homeZ=${(hz/n).toFixed(1)} homeY=${(hy/n).toFixed(1)} finalZ=${(fz/n).toFixed(1)} flightAge=${(ay/n).toFixed(2)}`);
}

// 最终 z 分布（粒子）
const zs = Array.from(sim.pz).sort((a,b)=>a-b);
console.log('finalZ p0', zs[0].toFixed(1), 'p5', zs[Math.floor(N*.05)].toFixed(1), 'p25', zs[Math.floor(N*.25)].toFixed(1), 'p50', zs[N>>1].toFixed(1), 'p75', zs[Math.floor(N*.75)].toFixed(1), 'p95', zs[Math.floor(N*.95)].toFixed(1), 'p100', zs[N-1].toFixed(1));
const xs = Array.from(sim.px).sort((a,b)=>a-b);
console.log('finalX p5', xs[Math.floor(N*.05)].toFixed(1), 'p50', xs[N>>1].toFixed(1), 'p95', xs[Math.floor(N*.95)].toFixed(1));

// 堆高剖面（过质心 x=0 列）
const ix0 = Math.round((0 - (-85))/0.5);
let line = '';
for (let iz = 0; iz < 292; iz += 4) {
  const z = -38 + (iz+0.5)*0.5;
  const h = sim.pile[iz*340+ix0];
  if (h > 0.05 || Math.abs(z) < 40) line += `z${z.toFixed(0)}:${h.toFixed(1)} `;
}
console.log('pile profile x=0:', line);
console.log('pile max', Math.max(...sim.pile).toFixed(2), 'finished', sim.finished, 'simTime', sim.simTime.toFixed(2), 'steps', steps);
