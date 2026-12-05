// 性能与松弛审计：单步耗时、网格最大邻接坡角
import { seedBenches, seedLithologies, seedDesigns } from '../src/core/seed';
import { Simulation, PHYS_DT, GRID_NX, GRID_NZ, GRID_CELL } from '../src/core/simulation';

const bs = seedBenches();
const ls = seedLithologies();
const ds = seedDesigns(bs, ls);

for (const id of ['design-a-seq', 'design-d-jointed-seq']) {
  const d = ds.find((x) => x.id === id)!;
  const sim = new Simulation(d, 777);
  // 预热 + 计时 240 步（约 2s 仿真）
  const t0 = performance.now();
  for (let k = 0; k < 240; k++) sim.update(PHYS_DT);
  const t1 = performance.now();
  const msPerStep = (t1 - t0) / 240;
  console.log(`${id}: 240 steps ${(t1 - t0).toFixed(0)}ms -> ${msPerStep.toFixed(3)} ms/step`);

  let steps = 240;
  while (!sim.finished && steps < 4000) { sim.update(PHYS_DT); steps++; }
  // 网格邻接最大坡角审计
  let maxAng = 0; let p99Ang = 0; const angs: number[] = [];
  const p = sim.pile;
  for (let iz = 0; iz < GRID_NZ; iz++) for (let ix = 0; ix < GRID_NX - 1; ix++) {
    const dh = Math.abs(p[iz*GRID_NX+ix] - p[iz*GRID_NX+ix+1]);
    const a = Math.atan(dh / GRID_CELL) * 180/Math.PI;
    angs.push(a); if (a > maxAng) maxAng = a;
  }
  angs.sort((a,b)=>a-b);
  p99Ang = angs[Math.floor(angs.length*0.99)];
  console.log(`${id}: finished=${sim.finished} steps=${steps} simT=${sim.simTime.toFixed(2)} gridMaxSlope=${maxAng.toFixed(1)}deg gridP99Slope=${p99Ang.toFixed(1)}deg pileMax=${Math.max(...p).toFixed(2)}`);
}
