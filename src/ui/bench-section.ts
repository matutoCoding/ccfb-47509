// 台阶横断面示意绘制（参数变化实时重绘）
import type { Bench } from '../core/types';
import { terrainHeight, faceRun } from '../core/geometry';

export function drawBenchSection(canvas: HTMLCanvasElement, bench: Bench): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 520;
  const h = canvas.clientHeight || 260;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const run = faceRun(bench);
  const zLo = -bench.benchWidth - 4;
  const zHi = run + 16;
  const yLo = -2;
  const yHi = bench.height + 4;
  const m = { l: 40, r: 16, t: 18, b: 34 };
  const X = (z: number) => m.l + ((z - zLo) / (zHi - zLo)) * (w - m.l - m.r);
  const Y = (y: number) => m.t + (1 - (y - yLo) / (yHi - yLo)) * (h - m.t - m.b);

  // 背景网格
  ctx.strokeStyle = 'rgba(148,163,184,0.12)'; ctx.lineWidth = 1;
  ctx.font = '10px system-ui'; ctx.fillStyle = '#64748b';
  for (let y = 0; y <= bench.height + 2; y += 3) {
    ctx.beginPath(); ctx.moveTo(m.l, Y(y)); ctx.lineTo(w - m.r, Y(y)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(y + 'm', m.l - 6, Y(y));
  }

  // 岩体剖面填充
  ctx.beginPath();
  ctx.moveTo(X(zLo), Y(0));
  for (let z = zLo; z <= zHi; z += 0.5) ctx.lineTo(X(z), Y(terrainHeight(bench, 0, z)));
  ctx.lineTo(X(zHi), Y(0));
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, Y(bench.height), 0, Y(0));
  grad.addColorStop(0, '#6b6256');
  grad.addColorStop(1, '#3a352d');
  ctx.fillStyle = grad; ctx.fill();
  // 地表线
  ctx.strokeStyle = '#d6c7a8'; ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let z = zLo; z <= zHi; z += 0.5) { const x = X(z), y = Y(terrainHeight(bench, 0, z)); z === zLo ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.stroke();

  // 坡顶线/坡脚
  ctx.strokeStyle = '#fbbf24'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(X(0), Y(bench.height)); ctx.lineTo(X(0), Y(0)); ctx.stroke();
  ctx.strokeStyle = '#7dd3fc';
  ctx.beginPath(); ctx.moveTo(X(run), Y(bench.height)); ctx.lineTo(X(run), Y(0)); ctx.stroke();
  ctx.setLineDash([]);

  // 高度标注
  ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1;
  const hx = X(-bench.benchWidth * 0.55);
  ctx.beginPath(); ctx.moveTo(hx, Y(0)); ctx.lineTo(hx, Y(bench.height)); ctx.stroke();
  ctx.fillStyle = '#fcd34d'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(`H=${bench.height}m`, hx + 6, Y(bench.height / 2));

  // 坡面角标注
  const ax = X(run * 0.5), ay = Y(bench.height - (run * 0.5) * Math.tan((bench.faceAngle * Math.PI) / 180));
  ctx.fillStyle = '#fda4af';
  ctx.fillText(`坡面角 ${bench.faceAngle}°`, ax + 8, ay - 10);
  // run 标注
  ctx.fillStyle = '#7dd3fc'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText(`坡面水平投影 ${run.toFixed(1)}m`, (X(0) + X(run)) / 2, Y(0) + 6);

  // 坐标轴
  ctx.fillStyle = '#94a3b8'; ctx.font = '11px system-ui';
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillText('z（垂直台阶走向，+z 指向自由面） m', (m.l + w - m.r) / 2, h - 16);

  // 自由面标签
  ctx.fillStyle = '#f87171'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('主自由面（坡面）', X(run + 7), Y(1.2));
  if (bench.freeFaces.includes('right') || bench.freeFaces.includes('left')) {
    ctx.fillStyle = '#f472b6';
    ctx.fillText('含侧向自由面', X(zHi - 6), Y(bench.height + 2.2));
  }
}
