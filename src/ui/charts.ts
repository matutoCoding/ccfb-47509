// Canvas 2D 图表：块度分布、爆堆剖面、平面爆堆/警戒图、方案对比叠加
import type { AnalysisResult, GradationStats, SimRun } from '../core/types';
import { terrainHeight } from '../core/geometry';

export const COMPARE_COLORS = ['#f59e0b', '#38bdf8', '#34d399', '#f472b6', '#a78bfa', '#f87171'];

function prepare(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const h = canvas.clientHeight || 300;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function ember(t: number, alpha = 1): string {
  // 0 -> 深褐, 0.5 -> 橙, 1 -> 亮黄
  const r = Math.round(60 + 195 * Math.min(1, t * 1.4));
  const g = Math.round(28 + 150 * Math.max(0, Math.min(1, t * 1.2 - 0.1)));
  const b = Math.round(18 + 60 * Math.max(0, t - 0.55));
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 块度质量分布柱状 + 质量累计曲线 + P50/P80 */
export function drawGradationChart(canvas: HTMLCanvasElement, g: GradationStats): void {
  const { ctx, w, h } = prepare(canvas);
  const m = { l: 52, r: 52, t: 18, b: 46 };
  const pw = w - m.l - m.r;
  const ph = h - m.t - m.b;
  const xMax = 1.6; // m
  const X = (d: number) => m.l + (Math.min(d, xMax) / xMax) * pw;
  const maxBar = Math.max(0.05, ...g.bins.map((b) => b.massFrac));
  const YL = (f: number) => m.t + ph * (1 - f / (maxBar * 1.15));
  const YR = (f: number) => m.t + ph * (1 - f);

  // 网格 + 左轴（质量分数）
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const f = (maxBar * 1.15 * i) / 4;
    const y = YL(f);
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); ctx.stroke();
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'right';
    ctx.fillText((f * 100).toFixed(0) + '%', m.l - 8, y);
    // 右轴累计
    ctx.fillStyle = '#67e8f9'; ctx.textAlign = 'left';
    ctx.fillText((i * 25) + '%', m.l + pw + 8, YR(i / 4));
  }
  // x 轴刻度（mm）
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let mm = 0; mm <= 1600; mm += 200) {
    const x = X(mm / 1000);
    ctx.strokeStyle = 'rgba(148,163,184,0.25)';
    ctx.beginPath(); ctx.moveTo(x, m.t + ph); ctx.lineTo(x, m.t + ph + 4); ctx.stroke();
    ctx.fillStyle = '#8b98ab';
    ctx.fillText(String(mm), x, m.t + ph + 8);
  }
  ctx.fillStyle = '#8b98ab';
  ctx.fillText('粒径 (mm)', m.l + pw / 2, h - 14);
  ctx.save();
  ctx.translate(14, m.t + ph / 2); ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center'; ctx.fillText('质量分数', 0, 0);
  ctx.restore();
  ctx.save();
  ctx.translate(w - 12, m.t + ph / 2); ctx.rotate(Math.PI / 2);
  ctx.textAlign = 'center'; ctx.fillStyle = '#67e8f9'; ctx.fillText('累计通过', 0, 0);
  ctx.restore();

  // 柱
  for (const b of g.bins) {
    if (b.min >= xMax) continue;
    const x0 = X(b.min), x1 = X(Math.min(b.max, xMax));
    const y = YL(b.massFrac);
    const grad = ctx.createLinearGradient(0, y, 0, m.t + ph);
    grad.addColorStop(0, '#fbbf24');
    grad.addColorStop(1, 'rgba(245,158,11,0.25)');
    ctx.fillStyle = grad;
    const bw = Math.max(2, x1 - x0 - 2);
    rr(ctx, x0 + 1, y, bw, m.t + ph - y, 3);
    ctx.fill();
  }

  // 累计质量曲线（passing 点）
  ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2.2; ctx.beginPath();
  g.passing.forEach((p, i) => {
    const x = X(p.size), y = YR(p.frac);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#22d3ee';
  for (const p of g.passing) { ctx.beginPath(); ctx.arc(X(p.size), YR(p.frac), 2.4, 0, Math.PI * 2); ctx.fill(); }

  // P50/P80
  const marks: [number, string, string][] = [[g.p50, '#34d399', 'P50'], [g.p80, '#f472b6', 'P80']];
  for (const [d, color, label] of marks) {
    if (d > xMax) continue;
    const x = X(d);
    ctx.strokeStyle = color; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${label} ${Math.round(d * 1000)}mm`, x, m.t - 2);
  }

  // 图例
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '11px system-ui';
  ctx.fillStyle = '#fbbf24'; ctx.fillRect(m.l, h - 20, 10, 10);
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('粒级质量占比', m.l + 14, h - 15);
  ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(m.l + 120, h - 15); ctx.lineTo(m.l + 134, h - 15); ctx.stroke();
  ctx.fillStyle = '#cbd5e1'; ctx.fillText('累计通过率', m.l + 140, h - 15);
}

/** 爆堆纵剖面（沿抛掷方向 z，过质心）+ 原台阶地形线 */
export function drawProfileChart(canvas: HTMLCanvasElement, design: SimRun['design'], r: AnalysisResult): void {
  const { ctx, w, h } = prepare(canvas);
  const m = { l: 48, r: 18, t: 16, b: 40 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;

  const pts = r.profileZ;
  let zHi = 40;
  for (const p of pts) if (p.h > 0.15) zHi = Math.max(zHi, p.z + 8);
  zHi = Math.min(zHi, 110);
  const zLo = -18;
  const yMax = Math.max(design.bench.height * 1.15, ...pts.map((p) => p.h)) * 1.05;
  const X = (z: number) => m.l + ((z - zLo) / (zHi - zLo)) * pw;
  const Y = (y: number) => m.t + ph - (y / yMax) * ph;

  // 网格
  ctx.font = '11px system-ui';
  for (let i = 0; i <= 5; i++) {
    const yv = (yMax * i) / 5;
    const y = Y(yv);
    ctx.strokeStyle = 'rgba(148,163,184,0.13)';
    ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); ctx.stroke();
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(yv.toFixed(0) + 'm', m.l - 8, y);
  }
  for (let z = Math.ceil(zLo / 10) * 10; z <= zHi; z += 10) {
    const x = X(z);
    ctx.strokeStyle = 'rgba(148,163,184,0.1)';
    ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke();
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(String(z), x, m.t + ph + 7);
  }
  ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center';
  ctx.fillText('沿抛掷方向 z (m)，坡顶线 z=0', m.l + pw / 2, h - 12);

  // 原台阶地形线（过质心 x）
  ctx.strokeStyle = 'rgba(148,163,184,0.75)'; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
  ctx.beginPath();
  for (let z = zLo; z <= zHi; z += 1) {
    const y = terrainHeight(design.bench, r.centroidX, z);
    const x = X(z), yy = Y(Math.min(y, yMax));
    if (z === zLo) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
  }
  ctx.stroke(); ctx.setLineDash([]);

  // 坡脚线
  ctx.strokeStyle = 'rgba(125,211,252,0.6)'; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(X(r.toeZ), m.t); ctx.lineTo(X(r.toeZ), m.t + ph); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#7dd3fc'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(`坡脚 z=${r.toeZ.toFixed(1)}m`, X(r.toeZ) + 4, m.t + 2);

  // 爆堆填充
  ctx.beginPath();
  ctx.moveTo(X(pts[0].z), Y(0));
  for (const p of pts) ctx.lineTo(X(p.z), Y(p.h));
  ctx.lineTo(X(pts[pts.length - 1].z), Y(0));
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, m.t, 0, m.t + ph);
  grad.addColorStop(0, 'rgba(251,191,36,0.85)');
  grad.addColorStop(1, 'rgba(245,158,11,0.12)');
  ctx.fillStyle = grad; ctx.fill();
  ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, i) => { const x = X(p.z), y = Y(p.h); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();

  // 质心
  ctx.fillStyle = '#f87171';
  ctx.beginPath(); ctx.arc(X(r.centroidZ), Y(profileAt(pts, r.centroidZ)), 4, 0, Math.PI * 2); ctx.fill();
  ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(`堆体质心 z=${r.centroidZ.toFixed(1)}m（坡脚前 ${r.centroidToeOffset >= 0 ? '+' : ''}${r.centroidToeOffset.toFixed(1)}m）`, X(r.centroidZ), Y(profileAt(pts, r.centroidZ)) - 8);
}

function profileAt(pts: { z: number; h: number }[], z: number): number {
  let best = pts[0], bd = Infinity;
  for (const p of pts) { const d = Math.abs(p.z - z); if (d < bd) { bd = d; best = p; } }
  return best.h;
}

/** 平面图：地形要素 + 堆高热图 + 岩块点 + 炮孔 + 警戒/飞石圆 */
export function drawPlanView(canvas: HTMLCanvasElement, run: SimRun): void {
  const { ctx, w, h } = prepare(canvas);
  const { design, result: r, sim } = run;
  const bench = design.bench;

  // 视野范围
  let minX = r.patternRect.minX - 6, maxX = r.patternRect.maxX + 6;
  let minZ = r.patternRect.minZ - 6, maxZ = r.patternRect.maxZ + 6;
  const warn = r.warningRadius;
  minX = Math.min(minX, r.patternRect.cx - warn); maxX = Math.max(maxX, r.patternRect.cx + warn);
  minZ = Math.min(minZ, r.patternRect.cz - warn); maxZ = Math.max(maxZ, r.patternRect.cz + warn);
  for (let i = 0; i < sim.N; i += 37) {
    minX = Math.min(minX, sim.px[i]); maxX = Math.max(maxX, sim.px[i]);
    minZ = Math.min(minZ, sim.pz[i]); maxZ = Math.max(maxZ, sim.pz[i]);
  }
  const pad = 34;
  const s = Math.min((w - pad * 2) / (maxX - minX), (h - pad * 2) / (maxZ - minZ));
  const OX = (x: number) => pad + (x - minX) * s;
  const OY = (z: number) => h - pad - (z - minZ) * s;

  ctx.fillStyle = '#0b1018'; ctx.fillRect(0, 0, w, h);

  // 网格 20m
  ctx.strokeStyle = 'rgba(148,163,184,0.08)'; ctx.lineWidth = 1;
  ctx.font = '10px system-ui'; ctx.fillStyle = '#5b6b80';
  for (let x = Math.ceil(minX / 20) * 20; x <= maxX; x += 20) {
    ctx.beginPath(); ctx.moveTo(OX(x), OY(minZ)); ctx.lineTo(OX(x), OY(maxZ)); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(x.toFixed(0), OX(x), h - 20);
  }
  for (let z = Math.ceil(minZ / 20) * 20; z <= maxZ; z += 20) {
    ctx.beginPath(); ctx.moveTo(OX(minX), OY(z)); ctx.lineTo(OX(maxX), OY(z)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(z.toFixed(0), pad - 6, OY(z));
  }

  // 台阶要素：台面/坡面/坡脚
  const hx = bench.sceneHalfX;
  ctx.fillStyle = 'rgba(100,116,139,0.10)';
  ctx.fillRect(OX(-hx), OY(0), OX(hx) - OX(-hx), OY(bench.benchWidth + 6) - OY(0) + 0); // z<0 台面（注意 OY 反向）
  // 坡面带 z 0..toe
  ctx.fillStyle = 'rgba(120,113,108,0.22)';
  ctx.fillRect(OX(-hx), OY(r.toeZ), OX(hx) - OX(-hx), OY(0) - OY(r.toeZ));
  ctx.strokeStyle = 'rgba(203,213,225,0.8)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(OX(-hx), OY(0)); ctx.lineTo(OX(hx), OY(0)); ctx.stroke(); // 坡顶线
  ctx.strokeStyle = 'rgba(125,211,252,0.8)';
  ctx.beginPath(); ctx.moveTo(OX(-hx), OY(r.toeZ)); ctx.lineTo(OX(hx), OY(r.toeZ)); ctx.stroke(); // 坡脚线
  // 侧向自由面脊线
  ctx.strokeStyle = 'rgba(244,114,182,0.7)'; ctx.setLineDash([5, 4]);
  for (const ff of bench.freeFaces) {
    if (ff === 'right') { ctx.beginPath(); ctx.moveTo(OX(bench.sideEdgeX), OY(minZ)); ctx.lineTo(OX(bench.sideEdgeX), OY(maxZ)); ctx.stroke(); }
    if (ff === 'left') { ctx.beginPath(); ctx.moveTo(OX(-bench.sideEdgeX), OY(minZ)); ctx.lineTo(OX(-bench.sideEdgeX), OY(maxZ)); ctx.stroke(); }
  }
  ctx.setLineDash([]);

  // 堆高热图
  const g = r.grid;
  for (let iz = 0; iz < g.nz; iz++) {
    const z = g.minZ + (iz + 0.5) * g.cell;
    for (let ix = 0; ix < g.nx; ix++) {
      const hh = g.h[iz * g.nx + ix];
      if (hh < 0.08) continue;
      const x = g.minX + (ix + 0.5) * g.cell;
      const t = Math.sqrt(Math.min(1, hh / Math.max(1, r.pileMaxHeight)));
      ctx.fillStyle = ember(t, 0.55 + 0.4 * t);
      const cx = OX(x), cy = OY(z);
      ctx.fillRect(cx - s * g.cell * 0.6, cy - s * g.cell * 0.6, s * g.cell * 1.2, s * g.cell * 1.2);
    }
  }

  // 岩块点（抽样）
  for (let i = 0; i < sim.N; i += 5) {
    if (sim.state[i] !== 2) continue;
    const d = sim.field.size[i];
    ctx.fillStyle = d > 1 ? 'rgba(254,202,120,0.9)' : 'rgba(203,183,150,0.55)';
    const sz = Math.max(1, Math.min(3.2, d * s * 0.5));
    ctx.fillRect(OX(sim.px[i]) - sz / 2, OY(sim.pz[i]) - sz / 2, sz, sz);
  }

  // 孔位（按延时着色）
  const delays = design.network.delays;
  let maxD = 1;
  for (const k in delays) maxD = Math.max(maxD, delays[k]);
  for (const hole of run.sim.holes) {
    const t = (delays[hole.id] ?? 0) / maxD;
    const x = OX(hole.x), y = OY(hole.z);
    ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = `hsl(${42 - 40 * t}, 92%, ${58 - 10 * t}%)`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.stroke();
  }

  // 孔网矩形
  ctx.strokeStyle = 'rgba(56,189,248,0.9)'; ctx.lineWidth = 1.4; ctx.setLineDash([7, 5]);
  ctx.strokeRect(OX(r.patternRect.minX), OY(r.patternRect.maxZ),
    OX(r.patternRect.maxX) - OX(r.patternRect.minX), OY(r.patternRect.minZ) - OY(r.patternRect.maxZ));
  ctx.setLineDash([]);

  // 警戒圆
  ctx.fillStyle = 'rgba(248,113,113,0.05)';
  ctx.beginPath(); ctx.arc(OX(r.patternRect.cx), OY(r.patternRect.cz), warn * s, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(248,113,113,0.95)'; ctx.lineWidth = 2; ctx.setLineDash([10, 7]);
  ctx.beginPath(); ctx.arc(OX(r.patternRect.cx), OY(r.patternRect.cz), warn * s, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#fca5a5'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText(`警戒半径 ${warn}m`, OX(r.patternRect.cx) + warn * s * 0.7, OY(r.patternRect.cz) - warn * s * 0.7);

  // 最远飞石点
  let farI = 0, farD = -1;
  for (let i = 0; i < sim.N; i++) if (sim.maxRange[i] > farD) { farD = sim.maxRange[i]; farI = i; }
  const fx = OX(sim.px[farI]), fy = OY(sim.pz[farI]);
  ctx.strokeStyle = '#f87171'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(fx - 6, fy - 6); ctx.lineTo(fx + 6, fy + 6); ctx.moveTo(fx + 6, fy - 6); ctx.lineTo(fx - 6, fy + 6); ctx.stroke();
  ctx.fillStyle = '#fecaca'; ctx.font = '12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(`飞石最远 ${r.flyrockMax.toFixed(1)}m`, fx + 9, fy);

  // 比例尺
  const barLen = 20 * s;
  ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(pad, h - 34); ctx.lineTo(pad + barLen, h - 34); ctx.stroke();
  ctx.fillStyle = '#e2e8f0'; ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillText('20 m', pad, h - 38);

  // 指北/方向标
  ctx.fillStyle = '#94a3b8'; ctx.font = '11px system-ui'; ctx.textAlign = 'right';
  ctx.fillText('↑ +z 抛掷方向', w - 12, 14);
}

/** 对比：多条质量累计曲线 */
export function drawCompareCurves(canvas: HTMLCanvasElement, items: { name: string; color: string; g: GradationStats }[]): void {
  const { ctx, w, h } = prepare(canvas);
  const m = { l: 50, r: 16, t: 16, b: 42 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  const xMax = 1600;
  const X = (mm: number) => m.l + (mm / xMax) * pw;
  const Y = (f: number) => m.t + ph * (1 - f);
  ctx.font = '11px system-ui';
  for (let i = 0; i <= 5; i++) {
    const f = i / 5, y = Y(f);
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); ctx.stroke();
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText((f * 100).toFixed(0) + '%', m.l - 8, y);
  }
  for (let mm = 0; mm <= 1600; mm += 200) {
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(String(mm), X(mm), m.t + ph + 7);
  }
  ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center';
  ctx.fillText('筛孔尺寸 (mm)', m.l + pw / 2, h - 12);

  for (const it of items) {
    ctx.strokeStyle = it.color; ctx.lineWidth = 2.4; ctx.beginPath();
    it.g.passing.forEach((p, i) => {
      const x = X(p.size * 1000), y = Y(p.frac);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  // 图例
  let lx = m.l + 8;
  ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
  for (const it of items) {
    ctx.strokeStyle = it.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(lx, m.t - 4); ctx.lineTo(lx + 18, m.t - 4); ctx.stroke();
    ctx.fillStyle = '#cbd5e1'; ctx.textAlign = 'left';
    const label = it.name.length > 12 ? it.name.slice(0, 12) + '…' : it.name;
    ctx.fillText(label, lx + 22, m.t - 4);
    lx += 22 + ctx.measureText(label).width + 18;
  }
}

/** 对比：多条爆堆 z 剖面 */
export function drawCompareProfiles(canvas: HTMLCanvasElement, items: { name: string; color: string; r: AnalysisResult }[]): void {
  const { ctx, w, h } = prepare(canvas);
  const m = { l: 48, r: 16, t: 16, b: 40 };
  const pw = w - m.l - m.r, ph = h - m.t - m.b;
  let zHi = 45; let yMax = 8;
  for (const it of items) for (const p of it.r.profileZ) {
    if (p.h > 0.15) zHi = Math.max(zHi, p.z + 6);
    yMax = Math.max(yMax, p.h);
  }
  zHi = Math.min(zHi, 110);
  const zLo = -18; yMax *= 1.1;
  const X = (z: number) => m.l + ((z - zLo) / (zHi - zLo)) * pw;
  const Y = (y: number) => m.t + ph - (y / yMax) * ph;
  ctx.font = '11px system-ui';
  for (let i = 0; i <= 5; i++) {
    const yv = (yMax * i) / 5, y = Y(yv);
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); ctx.stroke();
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(yv.toFixed(0) + 'm', m.l - 8, y);
  }
  for (let z = Math.ceil(zLo / 10) * 10; z <= zHi; z += 10) {
    ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(String(z), X(z), m.t + ph + 7);
  }
  ctx.fillStyle = '#8b98ab'; ctx.textAlign = 'center';
  ctx.fillText('沿抛掷方向 z (m)', m.l + pw / 2, h - 12);
  for (const it of items) {
    ctx.strokeStyle = it.color; ctx.lineWidth = 2.2; ctx.beginPath();
    it.r.profileZ.forEach((p, i) => { const x = X(p.z), y = Y(p.h); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
  let lx = m.l + 8;
  ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
  for (const it of items) {
    ctx.strokeStyle = it.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(lx, m.t - 4); ctx.lineTo(lx + 18, m.t - 4); ctx.stroke();
    ctx.fillStyle = '#cbd5e1'; ctx.textAlign = 'left';
    const label = it.name.length > 14 ? it.name.slice(0, 14) + '…' : it.name;
    ctx.fillText(label, lx + 22, m.t - 4);
    lx += 22 + ctx.measureText(label).width + 16;
  }
}
