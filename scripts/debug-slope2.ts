// 诊断 D-seq 网格陡坎：定位最大坡对，测试追加松弛
import { seedBenches, seedLithologies, seedDesigns } from '../src/core/seed';
import { Simulation, PHYS_DT, GRID_NX, GRID_NZ, GRID_CELL } from '../src/core/simulation';

const bs = seedBenches();
const ls = seedLithologies();
const ds = seedDesigns(bs, ls);
const d = ds.find((x) => x.id === 'design-d-jointed-seq')!;
const sim = new Simulation(d, 777);
let steps = 0;
while (!sim.finished && steps < 4000) { sim.update(PHYS_DT); steps++; }

function audit(label: string) {
  const p = sim.pile;
  let maxA = 0; let at = '';
  for (let iz = 0; iz < GRID_NZ; iz++) for (let ix = 0; ix < GRID_NX - 1; ix++) {
    const a = Math.atan(Math.abs(p[iz*GRID_NX+ix]-p[iz*GRID_NX+ix+1])/GRID_CELL)*180/Math.PI;
    if (a > maxA) { maxA = a; at = `h(${ix},${iz})=${p[iz*GRID_NX+ix].toFixed(2)} h(${ix+1},${iz})=${p[iz*GRID_NX+ix+1].toFixed(2)} x=${(-85+(ix+.5)*.5).toFixed(1)} z=${(-38+(iz+.5)*.5).toFixed(1)}`; }
  }
  console.log(label, 'maxSlope', maxA.toFixed(1), at);
}
audit('after finish relax(12):');
console.log('rgn', JSON.stringify((sim as any).rgn));
sim.relaxPile(60);
audit('after extra relax(60):');
sim.relaxPile(120);
audit('after extra relax(120):');
console.log('pileMax', Math.max(...sim.pile).toFixed(2), 'volume', (Array.from(sim.pile).reduce((a,b)=>a+b,0)*0.25).toFixed(0));
