// WebGPU 不可用时的 Canvas2D 俯视回退渲染（复用同一仿真引擎）
import type { BlastEngine } from '../core/engine';

export function drawFallback2D(
  canvas: HTMLCanvasElement,
  eng: BlastEngine,
  opts: { drawRocks: boolean; showHoles: boolean; warningRadius: number },
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = canvas.clientWidth || 800, h = canvas.clientHeight || 500;
  if (canvas.width !== Math.floor(w * dpr)) { canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr); }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0a0f18';
  ctx.fillRect(0, 0, w, h);

  const b = eng.design.bench;
  const xMin = Math.min(-b.crestLength / 2 - 10, eng.gx0) - 10;
  const xMax = Math.max(b.crestLength / 2 + 10, eng.gx0 + eng.nx) + 10;
  const zMin = eng.gz0 - 4;
  const zMax = Math.max(eng.faceRunM + 30, eng.gz0 + eng.nz) + 10;
  const s = Math.min(w / (xMax - xMin), h / (zMax - zMin));
  const ox = (w - (xMax - xMin) * s) / 2;
  const oy = (h - (zMax - zMin) * s) / 2;
  const X = (x: number) => ox + (x - xMin) * s;
  const Y = (z: number) => oy + (z - zMin) * s;

  // 台阶顶面
  ctx.fillStyle = 'rgba(74,88,110,0.5)';
  ctx.fillRect(X(-b.crestLength / 2), Y(0), b.crestLength * s, (0 - zMin) * s);
  ctx.strokeStyle = '#3ec6e0'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(X(-b.crestLength / 2), Y(0)); ctx.lineTo(X(b.crestLength / 2), Y(0)); ctx.stroke();
  // 坡趾
  ctx.strokeStyle = 'rgba(140,160,190,0.6)'; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(X(-b.crestLength / 2), Y(eng.faceRunM)); ctx.lineTo(X(b.crestLength / 2), Y(eng.faceRunM)); ctx.stroke();
  ctx.setLineDash([]);

  // 爆堆网格（稀疏绘制）
  ctx.fillStyle = 'rgba(255,138,61,0.5)';
  for (let iz = 0; iz < eng.nz; iz += 2) {
    for (let ix = 0; ix < eng.nx; ix += 2) {
      const v = eng.pile[iz * eng.nx + ix];
      if (v < 0.2) continue;
      ctx.globalAlpha = Math.min(0.8, v / 8);
      ctx.fillRect(X(eng.gx0 + ix * 1), Y(eng.gz0 + iz * 1), 2 * s, 2 * s);
    }
  }
  ctx.globalAlpha = 1;

  // 岩块
  if (opts.drawRocks) {
    for (let i = 0; i < eng.N; i++) {
      if (eng.state[i] === 0) continue;
      const r = Math.max(1, eng.rad[i] * s * 0.5);
      const cr = eng.col[i * 3] * 255 | 0, cg = eng.col[i * 3 + 1] * 255 | 0, cb = eng.col[i * 3 + 2] * 255 | 0;
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillRect(X(eng.px[i]) - r / 2, Y(eng.pz[i]) - r / 2, r + 0.6, r + 0.6);
    }
  }

  // 炮孔
  if (opts.showHoles) {
    const maxD = Math.max(1, ...eng.holes.map((hh) => hh.delayMs));
    for (const hh of eng.holes) {
      const t = hh.delayMs / maxD;
      ctx.fillStyle = `rgb(${Math.round(90 + 165 * t)},${Math.round(153 - 70 * t)},${Math.round(255 - 190 * t)})`;
      ctx.beginPath(); ctx.arc(X(hh.x), Y(hh.z), 3, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 冲击波环
  for (const ev of eng.events) {
    const age = eng.t - ev.t;
    if (age < 0 || age > 1.5) continue;
    const rad = (1.5 + age * 13) * s;
    ctx.strokeStyle = `rgba(255,160,60,${(1 - age / 1.5) * 0.8})`;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(X(ev.x), Y(ev.z), rad, 0, Math.PI * 2); ctx.stroke();
  }

  // 警戒圈
  if (opts.warningRadius > 0) {
    ctx.strokeStyle = 'rgba(245,196,81,0.9)'; ctx.setLineDash([7, 5]); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(X(eng.centerX), Y(eng.centerZ), opts.warningRadius * s, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.fillStyle = '#93a7c2'; ctx.font = '12px system-ui'; ctx.textAlign = 'left';
  ctx.fillText('Canvas2D 回退视图（当前浏览器无 WebGPU）· 顶视', 12, h - 12);
}
