// 炮孔平面布置 SVG（炮孔页/网路页共用的底图）
import type { Design, HoleInfo } from '../core/types';
import { toeZ } from '../core/geometry';
import { svgEl } from './dom';

export function renderHolePlanSVG(design: Design, holes: HoleInfo[], opts: {
  showLabels?: boolean;
  colorFor?: (h: HoleInfo) => string;
  radius?: number;
  interactive?: boolean;
  onHoleClick?: (h: HoleInfo) => void;
  selectedId?: string;
  showDimensions?: boolean;
} = {}): SVGSVGElement {
  const { bench } = design;
  const toe = toeZ(bench);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const h of holes) {
    minX = Math.min(minX, h.x); maxX = Math.max(maxX, h.x);
    minZ = Math.min(minZ, h.z); maxZ = Math.max(maxZ, h.z);
  }
  minX -= design.drill.holeSpacing + 8; maxX += design.drill.holeSpacing + 8;
  minZ = Math.min(minZ - design.drill.rowSpacing - 6, -bench.benchWidth - 2);
  maxZ = Math.max(toe + 12, maxZ + 6);

  const W = 760, H = 460, P = 46;
  const sx = (W - P * 2) / (maxX - minX);
  const sz = (H - P * 2) / (maxZ - minZ);
  const s = Math.min(sx, sz);
  const OX = (x: number) => P + (x - minX) * s + ((W - P * 2) - (maxX - minX) * s) / 2;
  const OY = (z: number) => H - P - (z - minZ) * s + ((H - P * 2) - (maxZ - minZ) * s) / 2;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'network-svg', style: 'width:100%;height:auto;max-height:520px' });
  svg.innerHTML = `
    <defs>
      <marker id="arrow-dim" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
        <path d="M0,0 L8,4 L0,8 z" fill="#94a3b8"/>
      </marker>
    </defs>`;

  // 区域底色
  const rect = (x0: number, z0: number, x1: number, z1: number, fill: string) => {
    svg.appendChild(svgEl('rect', {
      x: OX(x0), y: OY(z1), width: Math.max(1, (x1 - x0) * s), height: Math.max(1, (z1 - z0) * s),
      fill, stroke: 'none',
    }));
  };
  rect(minX, minZ, maxX, 0, '#16202e'); // 台面（z<0）
  rect(minX, 0, maxX, toe, '#2b261d'); // 坡面
  rect(minX, toe, maxX, maxZ, '#121a26'); // 下部地坪

  // 网格
  for (let x = Math.ceil(minX / 10) * 10; x <= maxX; x += 10) {
    svg.appendChild(svgEl('line', { x1: OX(x), y1: OY(minZ), x2: OX(x), y2: OY(maxZ), stroke: 'rgba(148,163,184,0.10)', 'stroke-width': 1 }));
  }
  for (let z = Math.ceil(minZ / 10) * 10; z <= maxZ; z += 10) {
    svg.appendChild(svgEl('line', { x1: OX(minX), y1: OY(z), x2: OX(maxX), y2: OY(z), stroke: 'rgba(148,163,184,0.10)', 'stroke-width': 1 }));
  }

  // 坡顶线 / 坡脚线
  svg.appendChild(svgEl('line', { x1: OX(minX), y1: OY(0), x2: OX(maxX), y2: OY(0), stroke: '#fbbf24', 'stroke-width': 2, 'stroke-dasharray': '7 5' }));
  svg.appendChild(svgEl('text', { x: OX(maxX) - 4, y: OY(0) - 6, fill: '#fcd34d', 'font-size': 12, 'text-anchor': 'end' }, [document.createTextNode('坡顶线 z=0')] as unknown as SVGElement[]));
  svg.appendChild(svgEl('line', { x1: OX(minX), y1: OY(toe), x2: OX(maxX), y2: OY(toe), stroke: '#7dd3fc', 'stroke-width': 2 }));
  svg.appendChild(svgEl('text', { x: OX(maxX) - 4, y: OY(toe) + 16, fill: '#7dd3fc', 'font-size': 12, 'text-anchor': 'end' }, [document.createTextNode(`坡脚线 z=${toe.toFixed(1)}m`)] as unknown as SVGElement[]));

  // 侧向自由面
  for (const ff of bench.freeFaces) {
    const ex = ff === 'right' ? bench.sideEdgeX : -bench.sideEdgeX;
    if (ex < minX || ex > maxX) continue;
    svg.appendChild(svgEl('line', { x1: OX(ex), y1: OY(minZ), x2: OX(ex), y2: OY(maxZ), stroke: '#f472b6', 'stroke-width': 1.8, 'stroke-dasharray': '6 4' }));
    svg.appendChild(svgEl('text', { x: OX(ex) + (ff === 'right' ? 6 : -6), y: OY(minZ) + 14, fill: '#f9a8d4', 'font-size': 11, 'text-anchor': ff === 'right' ? 'start' : 'end' }, [document.createTextNode(ff === 'right' ? '右侧自由面' : '左侧自由面')] as unknown as SVGElement[]));
  }

  // 尺寸标注（孔距 / 排距）
  if (opts.showDimensions !== false && holes.length >= 2) {
    const h00 = holes.find((h) => h.row === 0 && h.col === 0)!;
    const h01 = holes.find((h) => h.row === 0 && h.col === 1);
    const h10 = holes.find((h) => h.row === 1 && h.col === 0);
    if (h01) {
      const y = OY(h00.z) - 22;
      svg.appendChild(svgEl('line', { x1: OX(h00.x), y1: OY(h00.z) - 8, x2: OX(h00.x), y2: y + 4, stroke: '#94a3b8', 'stroke-width': 1 }));
      svg.appendChild(svgEl('line', { x1: OX(h01.x), y1: OY(h01.z) - 8, x2: OX(h01.x), y2: y + 4, stroke: '#94a3b8', 'stroke-width': 1 }));
      svg.appendChild(svgEl('line', { x1: OX(h00.x), y1: y, x2: OX(h01.x), y2: y, stroke: '#94a3b8', 'stroke-width': 1.4, 'marker-start': 'url(#arrow-dim)', 'marker-end': 'url(#arrow-dim)' }));
      svg.appendChild(svgEl('text', { x: (OX(h00.x) + OX(h01.x)) / 2, y: y - 6, fill: '#cbd5e1', 'font-size': 12, 'text-anchor': 'middle' }, [document.createTextNode(`孔距 ${design.drill.holeSpacing}m`)] as unknown as SVGElement[]));
    }
    if (h10) {
      const x = OX(h00.x) - 26;
      svg.appendChild(svgEl('line', { x1: OX(h00.x) - 8, y1: OY(h00.z), x2: x + 4, y2: OY(h00.z), stroke: '#94a3b8' }));
      svg.appendChild(svgEl('line', { x1: OX(h10.x) - 8, y1: OY(h10.z), x2: x + 4, y2: OY(h10.z), stroke: '#94a3b8' }));
      svg.appendChild(svgEl('line', { x1: x, y1: OY(h00.z), x2: x, y2: OY(h10.z), stroke: '#94a3b8', 'stroke-width': 1.4, 'marker-start': 'url(#arrow-dim)', 'marker-end': 'url(#arrow-dim)' }));
      svg.appendChild(svgEl('text', { x: x - 6, y: (OY(h00.z) + OY(h10.z)) / 2, fill: '#cbd5e1', 'font-size': 12, 'text-anchor': 'end', transform: `rotate(-90 ${x - 6} ${(OY(h00.z) + OY(h10.z)) / 2})` }, [document.createTextNode(`排距 ${design.drill.rowSpacing}m`)] as unknown as SVGElement[]));
    }
  }

  // 炮孔
  for (const h of holes) {
    const cx = OX(h.x), cy = OY(h.z);
    const color = opts.colorFor ? opts.colorFor(h) : '#f59e0b';
    const r = opts.radius ?? 5.5;
    const g = svgEl('g', { class: 'net-node', 'data-id': h.id });
    if (opts.onHoleClick) g.addEventListener('click', () => opts.onHoleClick!(h));
    if (opts.selectedId === h.id) {
      g.appendChild(svgEl('circle', { cx, cy, r: r + 5, fill: 'none', stroke: '#38bdf8', 'stroke-width': 2 }));
    }
    g.appendChild(svgEl('circle', { cx, cy, r: r + 4, fill: 'transparent', class: 'hit' }));
    g.appendChild(svgEl('circle', { cx, cy, r, fill: color, stroke: '#1c1305', 'stroke-width': 1.4 }));
    if (opts.showLabels !== false) {
      g.appendChild(svgEl('text', { x: cx + 8, y: cy - 7, fill: '#cbd5e1', 'font-size': 10 }, [document.createTextNode(h.id)] as unknown as SVGElement[]));
    }
    svg.appendChild(g);
  }

  // 方向标
  svg.appendChild(svgEl('text', { x: W - 12, y: H - 12, fill: '#94a3b8', 'font-size': 12, 'text-anchor': 'end' }, [document.createTextNode('+z 指向自由面 / 抛掷方向 ↑')] as unknown as SVGElement[]));
  return svg;
}
