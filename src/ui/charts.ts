// 纯 Canvas 2D 图表：块度直方图+累积曲线、爆堆剖面、平面热力图、分组柱状图、折线图
import type { SizeBin, ProfilePoint, PileHeatmap, BenchConfig } from '../core/types';

export const THEME = {
  bg: '#121a26', panel: '#16202e', grid: '#26344a', text: '#dbe6f5',
  muted: '#8fa3bd', accent: '#ff8a3d', cyan: '#3ec6e0', green: '#5fd08a',
  red: '#ff5d5d', yellow: '#f5c451', purple: '#a78bfa',
};

function prep(canvas: HTMLCanvasElement, hCss?: number): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const h = hCss ?? canvas.clientHeight ?? 260;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function axis(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.strokeStyle = THEME.grid;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
}

/** 块度分布直方图 + 累积通过率曲线 */
export function drawHistogram(canvas: HTMLCanvasElement, bins: SizeBin[], cum: { sizeMm: number; passPct: number }[]): void {
  const { ctx, w, h } = prep(canvas, 280);
  ctx.clearRect(0, 0, w, h);
  const ml = 58, mr = 46, mt = 18, mb = 52;
  const pw = w - ml - mr, ph = h - mt - mb;
  axis(ctx, ml, mt, pw, ph);
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  // 网格 + 左轴
  ctx.font = '11px system-ui';
  ctx.fillStyle = THEME.muted;
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const yy = mt + ph - (i / 4) * ph;
    ctx.strokeStyle = 'rgba(38,52,74,0.6)';
    ctx.beginPath(); ctx.moveTo(ml, yy); ctx.lineTo(ml + pw, yy); ctx.stroke();
    ctx.fillText(String(Math.round((maxCount * i) / 4)), ml - 6, yy + 4);
  }
  // 柱
  const bw = pw / bins.length;
  bins.forEach((b, i) => {
    const bh = (b.count / maxCount) * ph;
    const x = ml + i * bw + 3;
    const y = mt + ph - bh;
    const grad = ctx.createLinearGradient(0, y, 0, mt + ph);
    grad.addColorStop(0, '#ffb066');
    grad.addColorStop(1, '#c95a1e');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, bw - 6, bh);
    ctx.fillStyle = THEME.text;
    ctx.textAlign = 'center';
    ctx.font = '10px system-ui';
    ctx.fillText(b.label, x + (bw - 6) / 2, h - mb + 16);
    ctx.fillStyle = THEME.muted;
    ctx.fillText(String(b.count), x + (bw - 6) / 2, y - 4);
  });
  // 累积曲线（右轴 0-100%）
  ctx.strokeStyle = THEME.cyan;
  ctx.lineWidth = 2;
  ctx.beginPath();
  cum.forEach((c, i) => {
    const x = ml + ((c.sizeMm / 2000) * pw);
    const y = mt + ph - (c.passPct / 100) * ph;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = THEME.cyan;
  ctx.textAlign = 'left';
  for (const c of cum) {
    if (c.sizeMm > 1200) continue;
    const x = ml + (c.sizeMm / 2000) * pw;
    const y = mt + ph - (c.passPct / 100) * ph;
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = THEME.cyan;
  ctx.textAlign = 'left';
  ctx.fillText('累积通过率', ml + 8, mt + 12);
  ctx.fillStyle = THEME.muted;
  ctx.textAlign = 'center';
  ctx.fillText('块径 mm（等效粒径）', ml + pw / 2, h - 8);
  ctx.save();
  ctx.translate(13, mt + ph / 2); ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = THEME.muted; ctx.fillText('岩块数', 0, 0);
  ctx.restore();
}

/** 爆堆纵剖面：地形线 + 堆积填充 */
export function drawProfile(canvas: HTMLCanvasElement, profile: ProfilePoint[], bench: BenchConfig): void {
  const { ctx, w, h } = prep(canvas, 260);
  ctx.clearRect(0, 0, w, h);
  const ml = 44, mr = 16, mt = 16, mb = 34;
  const pw = w - ml - mr, ph = h - mt - mb;
  axis(ctx, ml, mt, pw, ph);
  const zs = profile.map((p) => p.z);
  const zMin = Math.min(...zs), zMax = Math.max(...zs);
  const yMax = Math.max(bench.height * 1.15, ...profile.map((p) => p.surfaceY)) * 1.05;
  const X = (z: number) => ml + ((z - zMin) / (zMax - zMin)) * pw;
  const Y = (y: number) => mt + ph - (y / yMax) * ph;
  // 网格 y
  ctx.font = '10px system-ui'; ctx.fillStyle = THEME.muted; ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const yv = (yMax * i) / 4;
    const yy = Y(yv);
    ctx.strokeStyle = 'rgba(38,52,74,0.55)';
    ctx.beginPath(); ctx.moveTo(ml, yy); ctx.lineTo(ml + pw, yy); ctx.stroke();
    ctx.fillText(yv.toFixed(0) + 'm', ml - 6, yy + 3);
  }
  // 地形填充
  ctx.beginPath();
  ctx.moveTo(X(zMin), Y(0));
  for (const p of profile) ctx.lineTo(X(p.z), Y(p.surfaceY - p.pileThick));
  ctx.lineTo(X(zMax), Y(0)); ctx.closePath();
  ctx.fillStyle = 'rgba(120,104,88,0.55)'; ctx.fill();
  ctx.strokeStyle = '#9c8a72'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  profile.forEach((p, i) => { const x = X(p.z), y = Y(p.surfaceY - p.pileThick); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke();
  // 爆堆填充
  ctx.beginPath();
  profile.forEach((p, i) => { const x = X(p.z), y = Y(p.surfaceY); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  for (let i = profile.length - 1; i >= 0; i--) {
    const p = profile[i];
    ctx.lineTo(X(p.z), Y(p.surfaceY - p.pileThick));
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(0, mt, 0, mt + ph);
  g.addColorStop(0, 'rgba(255,138,61,0.95)');
  g.addColorStop(1, 'rgba(190,84,26,0.75)');
  ctx.fillStyle = g; ctx.fill();
  // 坡顶/坡趾标记
  const run = bench.height / Math.tan((bench.faceAngle * Math.PI) / 180);
  ctx.strokeStyle = THEME.cyan; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(X(0), mt); ctx.lineTo(X(0), mt + ph); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(X(run), mt); ctx.lineTo(X(run), mt + ph); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = THEME.cyan; ctx.textAlign = 'center'; ctx.font = '10px system-ui';
  ctx.fillText('坡顶线', X(0), mt + 10);
  ctx.fillText('坡趾', X(run) + 26, mt + 22);
  // x 轴
  ctx.fillStyle = THEME.muted;
  for (let z = Math.ceil(zMin / 10) * 10; z < zMax; z += 20) {
    ctx.fillText(z + 'm', X(z), h - 12);
  }
  ctx.fillText('推进方向 z →', ml + pw / 2, h - 0);
}

/** 爆堆平面热力图 + 飞石点 + 警戒圈 */
export function drawHeatmap(
  canvas: HTMLCanvasElement,
  heat: PileHeatmap,
  opts: { flyPoints?: [number, number, number][]; warningRadius?: number; center?: { x: number; z: number }; maxD?: number } = {},
): void {
  const { ctx, w, h } = prep(canvas, 340);
  ctx.clearRect(0, 0, w, h);
  const ml = 12, mr = 12, mt = 12, mb = 26;
  const pw = w - ml - mr, ph = h - mt - mb;
  // 数据范围（含飞石与警戒圈）
  let xMin = heat.xMin, zMin = heat.zMin;
  let xMax = heat.xMin + heat.nx * heat.cell, zMax = heat.zMin + heat.nz * heat.cell;
  for (const [x, z] of opts.flyPoints ?? []) { xMin = Math.min(xMin, x - 6); xMax = Math.max(xMax, x + 6); zMin = Math.min(zMin, z - 6); zMax = Math.max(zMax, z + 6); }
  if (opts.warningRadius && opts.center) {
    xMin = Math.min(xMin, opts.center.x - opts.warningRadius); xMax = Math.max(xMax, opts.center.x + opts.warningRadius);
    zMin = Math.min(zMin, opts.center.z - opts.warningRadius); zMax = Math.max(zMax, opts.center.z + opts.warningRadius);
  }
  const sx = pw / (xMax - xMin), sz = ph / (zMax - zMin);
  const s = Math.min(sx, sz);
  const ox = ml + (pw - (xMax - xMin) * s) / 2;
  const oy = mt + (ph - (zMax - zMin) * s) / 2;
  const X = (x: number) => ox + (x - xMin) * s;
  const Y = (z: number) => oy + (z - zMin) * s;
  let maxH = 0.01;
  for (const v of heat.data) if (v > maxH) maxH = v;
  // 热力格
  for (let iz = 0; iz < heat.nz; iz++) {
    for (let ix = 0; ix < heat.nx; ix++) {
      const v = heat.data[iz * heat.nx + ix];
      if (v < 0.05) continue;
      const t = Math.min(1, v / (maxH * 0.85));
      const r = Math.round(60 + 195 * t);
      const g = Math.round(40 + 120 * t * (1 - t * 0.3));
      const b = Math.round(30 + 40 * (1 - t));
      ctx.fillStyle = `rgba(${r},${g},${b},${0.25 + 0.75 * t})`;
      const x = X(heat.xMin + ix * heat.cell);
      const y = Y(heat.zMin + iz * heat.cell);
      ctx.fillRect(x, y, heat.cell * s + 0.6, heat.cell * s + 0.6);
    }
  }
  // 飞石点
  if (opts.flyPoints) {
    for (const [x, z, d] of opts.flyPoints) {
      const far = d > (opts.maxD ?? 80) * 0.7;
      ctx.fillStyle = far ? 'rgba(255,93,93,0.85)' : 'rgba(62,198,224,0.5)';
      ctx.beginPath(); ctx.arc(X(x), Y(z), far ? 2.2 : 1.4, 0, Math.PI * 2); ctx.fill();
    }
  }
  // 警戒圈
  if (opts.warningRadius && opts.center) {
    ctx.strokeStyle = 'rgba(245,196,81,0.9)';
    ctx.setLineDash([7, 5]); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(X(opts.center.x), Y(opts.center.z), opts.warningRadius * s, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(245,196,81,0.5)';
    ctx.beginPath(); ctx.moveTo(X(opts.center.x) - 5, Y(opts.center.z)); ctx.lineTo(X(opts.center.x) + 5, Y(opts.center.z));
    ctx.moveTo(X(opts.center.x), Y(opts.center.z) - 5); ctx.lineTo(X(opts.center.x), Y(opts.center.z) + 5); ctx.stroke();
  }
  // 坡顶/坡趾参考线（z=0 与 z=run）
  ctx.fillStyle = THEME.muted; ctx.font = '10px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(`热力图：爆堆堆积厚度（格 ${heat.cell}m，峰值 ${maxH.toFixed(1)}m）`, ml + 2, h - 8);
}

/** 分组柱状图（对比页） */
export function drawGroupedBars(canvas: HTMLCanvasElement, labels: string[], series: { name: string; color: string; values: number[] }[], opts: { unit?: string; normalize?: boolean } = {}): void {
  const { ctx, w, h } = prep(canvas, 260);
  ctx.clearRect(0, 0, w, h);
  const ml = 40, mr = 12, mt = 26, mb = 64;
  const pw = w - ml - mr, ph = h - mt - mb;
  axis(ctx, ml, mt, pw, ph);
  const allV = series.flatMap((s) => s.values);
  const maxV = opts.normalize ? 100 : Math.max(1, ...allV) * 1.12;
  ctx.font = '10px system-ui'; ctx.fillStyle = THEME.muted; ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const yv = (maxV * i) / 4;
    const yy = mt + ph - (i / 4) * ph;
    ctx.strokeStyle = 'rgba(38,52,74,0.55)';
    ctx.beginPath(); ctx.moveTo(ml, yy); ctx.lineTo(ml + pw, yy); ctx.stroke();
    ctx.fillText(opts.normalize ? yv.toFixed(0) : yv.toFixed(0), ml - 5, yy + 3);
  }
  const groupW = pw / labels.length;
  const barW = Math.min(26, (groupW - 10) / series.length);
  labels.forEach((lab, gi) => {
    const gx = ml + gi * groupW + groupW / 2;
    series.forEach((s, si) => {
      const v = s.values[gi] ?? 0;
      const bh = (v / maxV) * ph;
      const x = gx - (series.length * barW) / 2 + si * barW + 1;
      const y = mt + ph - bh;
      ctx.fillStyle = s.color;
      ctx.fillRect(x, y, barW - 2, bh);
      if (barW > 12) {
        ctx.fillStyle = THEME.text; ctx.font = '9px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(opts.normalize ? String(Math.round(v)) : v.toFixed(0), x + barW / 2 - 1, y - 3);
      }
    });
    ctx.save();
    ctx.translate(gx, h - mb + 10);
    ctx.rotate(-0.32);
    ctx.fillStyle = THEME.text; ctx.font = '10px system-ui'; ctx.textAlign = 'right';
    ctx.fillText(lab.length > 12 ? lab.slice(0, 11) + '…' : lab, 0, 0);
    ctx.restore();
  });
  // 图例
  ctx.textAlign = 'left'; ctx.font = '11px system-ui';
  let lx = ml;
  for (const s of series) {
    ctx.fillStyle = s.color; ctx.fillRect(lx, 8, 10, 10);
    ctx.fillStyle = THEME.text; ctx.fillText(s.name, lx + 14, 17);
    lx += ctx.measureText(s.name).width + 34;
  }
}

/** 多折线图（延时扫描趋势） */
export function drawLineChart(canvas: HTMLCanvasElement, xs: number[], series: { name: string; color: string; values: number[] }[], yLabel?: string): void {
  const { ctx, w, h } = prep(canvas, 240);
  ctx.clearRect(0, 0, w, h);
  const ml = 44, mr = 14, mt = 26, mb = 34;
  const pw = w - ml - mr, ph = h - mt - mb;
  axis(ctx, ml, mt, pw, ph);
  const all = series.flatMap((s) => s.values);
  const yMin = Math.min(...all) * 0.92, yMax = Math.max(...all) * 1.05;
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const X = (x: number) => ml + ((x - xMin) / (xMax - xMin || 1)) * pw;
  const Y = (y: number) => mt + ph - ((y - yMin) / (yMax - yMin || 1)) * ph;
  ctx.font = '10px system-ui'; ctx.fillStyle = THEME.muted; ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const yv = yMin + ((yMax - yMin) * i) / 4;
    ctx.fillText(yv.toFixed(0), ml - 5, Y(yv) + 3);
  }
  ctx.textAlign = 'center';
  for (const x of xs) ctx.fillText(String(x), X(x), h - 12);
  series.forEach((s) => {
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
    s.values.forEach((v, i) => { const x = X(xs[i]), y = Y(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    s.values.forEach((v, i) => { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(X(xs[i]), Y(v), 3, 0, Math.PI * 2); ctx.fill(); });
  });
  ctx.textAlign = 'left'; ctx.font = '11px system-ui';
  let lx = ml;
  for (const s of series) {
    ctx.fillStyle = s.color; ctx.fillRect(lx, 8, 10, 10);
    ctx.fillStyle = THEME.text; ctx.fillText(s.name, lx + 14, 17);
    lx += ctx.measureText(s.name).width + 30;
  }
  if (yLabel) {
    ctx.save(); ctx.translate(13, mt + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = THEME.muted; ctx.textAlign = 'center'; ctx.fillText(yLabel, 0, 0); ctx.restore();
  }
}
