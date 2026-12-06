// 设计页 2D 示意图：俯视孔网/延时着色 + 台阶剖面
import type { Design } from '../core/types';
import { resolveHoles } from '../core/network-model';
import { faceRun } from '../core/design';

const C = {
  bench: '#3a4658', benchEdge: '#7d93b0', rock: '#5b5148', hole: '#0e141d',
  text: '#dbe6f5', muted: '#8fa3bd', accent: '#ff8a3d', cyan: '#3ec6e0', grid: '#26344a',
};

function prep(canvas: HTMLCanvasElement, hCss = 320) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 700;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(hCss * dpr);
  canvas.style.height = hCss + 'px';
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h: hCss };
}

function delayColor(ms: number, max: number): string {
  const t = Math.max(0, Math.min(1, ms / Math.max(1, max)));
  const stops: [number, [number, number, number]][] = [
    [0, [90, 153, 255]], [0.33, [51, 230, 217]], [0.6, [115, 217, 89]],
    [0.8, [255, 199, 64]], [1, [255, 82, 64]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return `rgb(${Math.round(c0[0] + (c1[0] - c0[0]) * k)},${Math.round(c0[1] + (c1[1] - c0[1]) * k)},${Math.round(c0[2] + (c1[2] - c0[2]) * k)})`;
    }
  }
  return 'rgb(255,82,64)';
}

/** 俯视图：台阶顶面矩形 + 孔网 + 延时配色 + 自由面方向 */
export function drawPlan(canvas: HTMLCanvasElement, d: Design): void {
  const { ctx, w, h } = prep(canvas, 360);
  ctx.clearRect(0, 0, w, h);
  const holes = resolveHoles(d);
  const b = d.bench, p = d.holes;
  const run = faceRun(b);
  // 世界范围（局部坐标）
  const xMin = Math.min(-b.crestLength / 2, ...holes.map((hh) => hh.x - p.spacing));
  const xMax = Math.max(b.crestLength / 2, ...holes.map((hh) => hh.x + p.spacing));
  const zMin = -b.benchWidth;
  const zMax = run + 6;
  const pad = 46;
  const s = Math.min((w - pad * 2) / (xMax - xMin), (h - pad * 2) / (zMax - zMin));
  const ox = (w - (xMax - xMin) * s) / 2;
  const oy = (h - (zMax - zMin) * s) / 2;
  const X = (x: number) => ox + (x - xMin) * s;
  const Y = (z: number) => oy + (z - zMin) * s;

  // 网格
  ctx.strokeStyle = 'rgba(38,52,74,0.5)'; ctx.lineWidth = 1;
  for (let gx = Math.ceil(xMin / 10) * 10; gx < xMax; gx += 10) {
    ctx.beginPath(); ctx.moveTo(X(gx), Y(zMin)); ctx.lineTo(X(gx), Y(zMax)); ctx.stroke();
  }
  for (let gz = Math.ceil(zMin / 10) * 10; gz < zMax; gz += 10) {
    ctx.beginPath(); ctx.moveTo(X(xMin), Y(gz)); ctx.lineTo(X(xMax), Y(gz)); ctx.stroke();
  }

  // 台阶顶面
  ctx.fillStyle = 'rgba(74,88,110,0.55)';
  ctx.fillRect(X(-b.crestLength / 2), Y(0), b.crestLength * s, (0 - zMin) * s);
  ctx.strokeStyle = C.benchEdge; ctx.lineWidth = 1.5;
  ctx.strokeRect(X(-b.crestLength / 2), Y(0), b.crestLength * s, (0 - zMin) * s);
  // 坡面带（z 0..run）
  ctx.fillStyle = 'rgba(120,104,88,0.5)';
  ctx.fillRect(X(-b.crestLength / 2), Y(run), b.crestLength * s, run * s);
  // 坡顶线（粗青）
  ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(X(-b.crestLength / 2), Y(0)); ctx.lineTo(X(b.crestLength / 2), Y(0)); ctx.stroke();
  // 坡趾线
  ctx.strokeStyle = 'rgba(140,160,190,0.7)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
  ctx.beginPath(); ctx.moveTo(X(-b.crestLength / 2), Y(run)); ctx.lineTo(X(b.crestLength / 2), Y(run)); ctx.stroke();
  ctx.setLineDash([]);

  // 正面自由面箭头
  const ax = X(0), az = Y(run + 3.2);
  ctx.strokeStyle = C.accent; ctx.fillStyle = C.accent; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(ax, Y(0) + 4); ctx.lineTo(ax, az - 8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(ax, az); ctx.lineTo(ax - 6, az - 10); ctx.lineTo(ax + 6, az - 10); ctx.closePath(); ctx.fill();
  ctx.font = '12px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('正面自由面 / 抛掷方向 +z', ax, az + 16);

  // 侧面自由面标记
  if (b.freeFaces.includes('right')) {
    ctx.strokeStyle = C.accent; ctx.lineWidth = 2;
    const rx = X(b.crestLength / 2);
    ctx.beginPath(); ctx.moveTo(rx, Y(zMin + 2)); ctx.lineTo(rx, Y(0)); ctx.stroke();
    ctx.fillText('右侧自由面', rx + 40, Y(-b.benchWidth / 2));
  }
  if (b.freeFaces.includes('left')) {
    ctx.strokeStyle = C.accent; ctx.lineWidth = 2;
    const lx = X(-b.crestLength / 2);
    ctx.beginPath(); ctx.moveTo(lx, Y(zMin + 2)); ctx.lineTo(lx, Y(0)); ctx.stroke();
    ctx.fillText('左侧自由面', lx - 40, Y(-b.benchWidth / 2));
  }

  // 炮孔
  const maxD = Math.max(1, ...holes.map((hh) => hh.delayMs));
  const hr = Math.max(3.2, (p.diameter / 1000) * s * 0.9 + 2);
  for (const hh of holes) {
    const x = X(hh.x), y = Y(hh.z);
    ctx.fillStyle = delayColor(hh.delayMs, maxD);
    ctx.beginPath(); ctx.arc(x, y, hr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    if (hr > 5) {
      ctx.fillStyle = '#0b111a'; ctx.font = 'bold 8px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(hh.id + 1), x, y + 0.5);
      ctx.textBaseline = 'alphabetic';
    }
  }

  // 尺寸标注
  ctx.fillStyle = C.muted; ctx.font = '11px system-ui'; ctx.textAlign = 'center';
  const dimY = Y(zMin) - 14;
  ctx.strokeStyle = C.muted; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(X(-b.crestLength / 2), dimY); ctx.lineTo(X(b.crestLength / 2), dimY); ctx.stroke();
  ctx.fillText(`台阶走向长度 ${b.crestLength}m`, (X(-b.crestLength / 2) + X(b.crestLength / 2)) / 2, dimY - 5);
  // 孔距标注（最后排上方，带引线）
  if (p.cols > 1) {
    const br = p.rows - 1;
    const h0 = holes.find((hh) => hh.row === br && hh.col === 0)!;
    const h1 = holes.find((hh) => hh.row === br && hh.col === 1)!;
    const ly = Y(h0.z) - 15;
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(X(h0.x), ly + 5); ctx.lineTo(X(h0.x), Y(h0.z) - 5);
    ctx.moveTo(X(h1.x), ly + 5); ctx.lineTo(X(h1.x), Y(h1.z) - 5);
    ctx.moveTo(X(h0.x), ly + 2); ctx.lineTo(X(h1.x), ly + 2);
    ctx.stroke();
    ctx.fillStyle = C.cyan; ctx.font = '11px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(`孔距 ${p.spacing}m`, (X(h0.x) + X(h1.x)) / 2, ly - 2);
  }
  // 排距标注（最左列左侧）
  if (p.rows > 1) {
    const ra = p.rows - 2, rb = p.rows - 1;
    const a = holes.find((hh) => hh.row === ra && hh.col === 0)!;
    const b = holes.find((hh) => hh.row === rb && hh.col === 0)!;
    const lx = X(a.x) - 12;
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(lx - 4, Y(a.z)); ctx.lineTo(X(a.x) - 5, Y(a.z));
    ctx.moveTo(lx - 4, Y(b.z)); ctx.lineTo(X(b.x) - 5, Y(b.z));
    ctx.moveTo(lx - 4, Y(a.z)); ctx.lineTo(lx - 4, Y(b.z));
    ctx.stroke();
    ctx.fillStyle = C.cyan; ctx.font = '11px system-ui'; ctx.textAlign = 'right';
    ctx.fillText(`排距 ${p.rowSpacing}m`, lx - 8, (Y(a.z) + Y(b.z)) / 2 + 4);
  }

  // 图例
  const lgX = w - 150, lgY = h - 26;
  const grad = ctx.createLinearGradient(lgX, 0, lgX + 120, 0);
  [['0', 0], ['0.33', 0.33], ['0.6', 0.6], ['0.8', 0.8], ['1', 1]].forEach(([, t]) => {
    const ms = Number(t) * maxD;
    grad.addColorStop(Number(t), delayColor(ms, maxD));
  });
  ctx.fillStyle = grad; ctx.fillRect(lgX, lgY, 120, 8);
  ctx.fillStyle = C.muted; ctx.font = '10px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(`延时 0ms`, lgX, lgY + 22);
  ctx.textAlign = 'right';
  ctx.fillText(`${maxD.toFixed(0)}ms`, lgX + 120, lgY + 22);
}

/** 剖面图：台阶几何 + 炮孔装药结构 */
export function drawSection(canvas: HTMLCanvasElement, d: Design): void {
  const { ctx, w, h } = prep(canvas, 320);
  ctx.clearRect(0, 0, w, h);
  const b = d.bench, p = d.holes;
  const run = faceRun(b);
  const zMin = -b.benchWidth - 2, zMax = run + 8;
  const yMin = -p.subdrill - 1.5, yMax = b.height + 3;
  const padL = 46, padR = 20, padT = 20, padB = 34;
  const s = Math.min((w - padL - padR) / (zMax - zMin), (h - padT - padB) / (yMax - yMin));
  const ox = padL + ((w - padL - padR) - (zMax - zMin) * s) / 2;
  const oy = padT + ((h - padT - padB) - (yMax - yMin) * s) / 2;
  const X = (z: number) => ox + (z - zMin) * s;
  const Y = (y: number) => oy + (yMax - y) * s;

  // 网格
  ctx.strokeStyle = 'rgba(38,52,74,0.5)'; ctx.font = '10px system-ui'; ctx.fillStyle = C.muted;
  for (let y = 0; y <= b.height; y += 2) {
    ctx.beginPath(); ctx.moveTo(padL, Y(y)); ctx.lineTo(w - padR, Y(y)); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillText(y + 'm', padL - 6, Y(y) + 3);
  }
  for (let z = Math.ceil(zMin / 5) * 5; z < zMax; z += 5) {
    ctx.beginPath(); ctx.moveTo(X(z), padT); ctx.lineTo(X(z), h - padB); ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillText(z + '', X(z), h - 24);
  }

  // 台阶岩体剖面多边形
  ctx.beginPath();
  ctx.moveTo(X(zMin), Y(0));
  ctx.lineTo(X(0), Y(b.height));           // 坡顶
  ctx.lineTo(X(run), Y(0));                // 坡趾
  ctx.lineTo(X(zMax), Y(0));
  ctx.lineTo(X(zMax), Y(yMin));
  ctx.lineTo(X(zMin), Y(yMin));
  ctx.closePath();
  const rg = ctx.createLinearGradient(0, Y(b.height), 0, Y(0));
  rg.addColorStop(0, '#6b5f52'); rg.addColorStop(1, '#40382f');
  ctx.fillStyle = rg; ctx.fill();
  ctx.strokeStyle = C.benchEdge; ctx.lineWidth = 1.6; ctx.stroke();
  // 坡面线高亮
  ctx.strokeStyle = C.cyan; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(X(0), Y(b.height)); ctx.lineTo(X(run), Y(0)); ctx.stroke();

  // 角度标注
  const ang = (b.faceAngle * Math.PI) / 180;
  ctx.strokeStyle = C.accent; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(X(run), Y(0), 22, Math.PI, Math.PI - ang, true); ctx.stroke();
  ctx.fillStyle = C.accent; ctx.textAlign = 'left'; ctx.font = '11px system-ui';
  ctx.fillText(`坡面角 ${b.faceAngle}°`, X(run) - 78, Y(0) - 18);
  // 高度标注
  ctx.strokeStyle = C.muted;
  ctx.beginPath(); ctx.moveTo(X(zMin + 1), Y(0)); ctx.lineTo(X(zMin + 1), Y(b.height)); ctx.stroke();
  ctx.fillText(`H=${b.height}m`, X(zMin + 2), Y(b.height / 2));

  // 炮孔（取中列示意）
  const holes = resolveHoles(d).filter((hh) => hh.col === Math.floor(p.cols / 2));
  for (const hh of holes) {
    const x = X(hh.z); // 剖面横轴=z
    // 孔身
    ctx.strokeStyle = '#0b111a'; ctx.lineWidth = Math.max(2, (p.diameter / 1000) * s * 0.5);
    ctx.beginPath(); ctx.moveTo(x, Y(hh.collarY)); ctx.lineTo(x, Y(hh.bottomY)); ctx.stroke();
    // 装药段
    ctx.strokeStyle = C.accent; ctx.lineWidth = Math.max(2.5, (p.diameter / 1000) * s * 0.5);
    ctx.beginPath(); ctx.moveTo(x, Y(hh.chargeTopY)); ctx.lineTo(x, Y(hh.chargeBottomY)); ctx.stroke();
    // 填塞段
    ctx.strokeStyle = '#b9c4d4'; ctx.lineWidth = Math.max(2, (p.diameter / 1000) * s * 0.5);
    ctx.beginPath(); ctx.moveTo(x, Y(hh.collarY)); ctx.lineTo(x, Y(hh.chargeTopY)); ctx.stroke();
    // 孔口延时标签
    ctx.fillStyle = delayColor(hh.delayMs, Math.max(1, ...resolveHoles(d).map((q) => q.delayMs)));
    ctx.font = '10px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(`${hh.delayMs}ms`, x, Y(hh.collarY) - 6);
  }
  // 图例
  const ly = h - 8;
  ctx.textAlign = 'left'; ctx.font = '11px system-ui';
  ctx.fillStyle = C.accent; ctx.fillRect(padL, ly - 10, 14, 4); ctx.fillStyle = C.text; ctx.fillText('装药段', padL + 20, ly);
  ctx.fillStyle = '#b9c4d4'; ctx.fillRect(padL + 90, ly - 10, 14, 4); ctx.fillStyle = C.text; ctx.fillText('填塞', padL + 110, ly);
  ctx.fillStyle = C.cyan; ctx.fillRect(padL + 160, ly - 10, 14, 3); ctx.fillStyle = C.text; ctx.fillText('台阶坡面', padL + 180, ly);
}
