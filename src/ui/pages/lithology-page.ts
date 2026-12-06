import type { AppCtx } from '../context';
import { sliderHtml, numberHtml, bindFields, onAct } from '../fields';
import { clamp } from '../../core/mathx';
import type { LithologyConfig } from '../../core/types';

interface RockPreset {
  name: string;
  lith: LithologyConfig;
}

const PRESETS: RockPreset[] = [
  { name: '致密赤铁矿', lith: { rockName: '赤铁矿（致密）', hardness: 16, ucs: 245, density: 3400, jointSpacing: 2.6, jointStrike: -20, jointDip: 72, jointDevelopment: 0.28, rockColor: [0.42, 0.24, 0.20] } },
  { name: '含铁石英岩', lith: { rockName: '含铁石英岩', hardness: 12, ucs: 180, density: 3200, jointSpacing: 1.8, jointStrike: 15, jointDip: 65, jointDevelopment: 0.5, rockColor: [0.34, 0.31, 0.30] } },
  { name: '磁铁矿', lith: { rockName: '磁铁矿', hardness: 10, ucs: 150, density: 3300, jointSpacing: 1.4, jointStrike: 78, jointDip: 60, jointDevelopment: 0.62, rockColor: [0.26, 0.27, 0.30] } },
  { name: '风化片岩', lith: { rockName: '风化片岩', hardness: 5, ucs: 58, density: 2600, jointSpacing: 0.8, jointStrike: 42, jointDip: 55, jointDevelopment: 0.85, rockColor: [0.45, 0.40, 0.32] } },
  { name: '灰岩/白云岩', lith: { rockName: '灰岩', hardness: 8, ucs: 110, density: 2700, jointSpacing: 1.6, jointStrike: 10, jointDip: 70, jointDevelopment: 0.45, rockColor: [0.55, 0.53, 0.48] } },
  { name: '闪长岩', lith: { rockName: '闪长岩', hardness: 14, ucs: 210, density: 2900, jointSpacing: 2.2, jointStrike: 35, jointDip: 80, jointDevelopment: 0.35, rockColor: [0.48, 0.47, 0.45] } },
];

const SWATCHES: [number, number, number][] = [
  [0.34, 0.31, 0.30], [0.42, 0.24, 0.20], [0.26, 0.27, 0.30],
  [0.45, 0.40, 0.32], [0.55, 0.53, 0.48], [0.30, 0.36, 0.34], [0.50, 0.30, 0.22],
];

function hardnessLabel(f: number): string {
  if (f < 4) return '极软岩';
  if (f < 7) return '软岩';
  if (f < 10) return '中硬岩';
  if (f < 14) return '坚硬岩';
  return '极坚硬岩';
}

function drawRockPreview(canvas: HTMLCanvasElement, L: LithologyConfig) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 480, h = 220;
  canvas.width = w * dpr; canvas.height = h * dpr;
  canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#0d1420'; ctx.fillRect(0, 0, w, h);
  // 节理方向线（贯穿背景）
  const ang = (L.jointStrike * Math.PI) / 180;
  ctx.strokeStyle = `rgba(255,255,255,${0.05 + L.jointDevelopment * 0.12})`;
  ctx.lineWidth = 1;
  const spacing = 26 + L.jointSpacing * 26;
  for (let off = -h; off < w + h; off += spacing) {
    ctx.beginPath();
    ctx.moveTo(off - Math.sin(ang) * h, 0);
    ctx.lineTo(off + Math.sin(ang) * h, h);
    ctx.stroke();
  }
  // 随机多边形岩块
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const n = 26;
  for (let i = 0; i < n; i++) {
    const cx = rnd() * w, cy = rnd() * h, r = 18 + rnd() * 42;
    const verts = 6 + Math.floor(rnd() * 3);
    const pts: [number, number][] = [];
    for (let k = 0; k < verts; k++) {
      const a = (k / verts) * Math.PI * 2 + rnd() * 0.3;
      const rr = r * (0.7 + rnd() * 0.5);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.8]);
    }
    const cv = 0.75 + rnd() * 0.5;
    ctx.beginPath();
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = `rgb(${clamp(L.rockColor[0] * 255 * cv, 0, 255) | 0},${clamp(L.rockColor[1] * 255 * cv, 0, 255) | 0},${clamp(L.rockColor[2] * 255 * cv, 0, 255) | 0})`;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
    // 受光面
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fill();
  }
  ctx.fillStyle = '#93a7c2'; ctx.font = '11px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(`节理走向 ${L.jointStrike}° / 倾角 ${L.jointDip}° · 发育度 ${L.jointDevelopment.toFixed(2)} · 节理间距 ${L.jointSpacing}m`, 10, h - 10);
}

export function mountLithologyPage(root: HTMLElement, ctx: AppCtx): () => void {
  let offAct: (() => void) | null = null;
  const render = () => {
    const d = ctx.current();
    const L = d.lithology;
    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>② 岩性与节理</h1>
          <div class="sub">录入岩石硬度（普氏系数 f 与 UCS）、密度与节理方向/间距。硬度越高、节理越不发育，同等装药下块度越粗；节理方向影响破裂的各向异性与波浪偏抛。</div>
        </div>
        <div class="actions"><button class="btn primary" data-act="go-holes">下一步：炮孔设计 →</button></div>
      </div>
      <div class="grid grid-form-view">
        <div class="card">
          <h2>岩性参数 <span class="tag">Lithology</span></h2>
          <p class="card-sub">选择典型岩性快速填充，或逐项录入。</p>
          <div class="preset-row">
            ${PRESETS.map((p, i) => `<button class="preset-btn ${L.rockName === p.lith.rockName ? 'on' : ''}" data-act="preset" data-i="${i}">${p.name}</button>`).join('')}
          </div>
          ${textField('lithology.rockName', '岩石名称', L.rockName)}
          ${sliderHtml('lithology.hardness', '普氏硬度系数 f', 2, 20, 0.5, L.hardness, '')}
          ${numberHtml('lithology.ucs', '单轴抗压强度 UCS', 20, 320, 1, L.ucs, ' MPa')}
          ${sliderHtml('lithology.density', '岩石密度', 2400, 3800, 10, L.density, ' kg/m³')}
          ${sliderHtml('lithology.jointSpacing', '节理间距', 0.3, 4, 0.1, L.jointSpacing, ' m')}
          ${sliderHtml('lithology.jointStrike', '节理走向（相对台阶走向 x）', -90, 90, 1, L.jointStrike, '°')}
          ${sliderHtml('lithology.jointDip', '节理倾角', 10, 90, 1, L.jointDip, '°')}
          ${sliderHtml('lithology.jointDevelopment', '节理发育程度', 0, 1, 0.01, L.jointDevelopment, '')}
          <div class="form-row cols-2" style="grid-template-columns:118px 1fr">
            <label>岩体颜色</label>
            <div class="check-row">
              ${SWATCHES.map((c, i) => `<button type="button" data-act="color" data-i="${i}" title="颜色 ${i + 1}" style="width:26px;height:26px;border-radius:7px;border:2px solid ${Math.abs(L.rockColor[0] - c[0]) < 0.02 && Math.abs(L.rockColor[1] - c[1]) < 0.02 ? '#ff8a3d' : '#28364d'};background:rgb(${c.map((v) => Math.round(v * 255)).join(',')});cursor:pointer"></button>`).join('')}
            </div>
          </div>
          <div id="lithHint"></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
          <div class="card">
            <h2>岩体纹理预览</h2>
            <canvas id="rockCanvas" class="canvas-fill"></canvas>
          </div>
          <div class="card">
            <h2>对爆破的影响（模型推断）</h2>
            <div id="lithImpact" class="kv-grid"></div>
          </div>
        </div>
      </div>`;

    const canvas = root.querySelector<HTMLCanvasElement>('#rockCanvas')!;
    const hint = root.querySelector<HTMLElement>('#lithHint')!;
    const impact = root.querySelector<HTMLElement>('#lithImpact')!;

    const refresh = () => {
      const cur = ctx.current().lithology;
      drawRockPreview(canvas, cur);
      const q = ctx.current().holes.chargeKg / (ctx.current().holes.spacing * ctx.current().holes.rowSpacing * ctx.current().bench.height);
      const jointFactor = clamp(0.7 + cur.jointSpacing * 0.18, 0.8, 1.6) * (1 - 0.25 * cur.jointDevelopment);
      const d50est = 0.42 * Math.pow(cur.hardness / 10, 0.55) * Math.pow(0.5 / q, 0.5) * jointFactor;
      const boulderRisk = clamp((cur.hardness - 8) * 4 + (2 - cur.jointDevelopment) * 12 + (cur.jointSpacing - 1.5) * 6, 2, 60);
      hint.innerHTML = `<div class="warn-line ${cur.hardness >= 13 ? '' : 'ok-line'}">
        <span>●</span><span>${hardnessLabel(cur.hardness)}（f=${cur.hardness}，UCS≈${cur.ucs}MPa）；节理${cur.jointDevelopment > 0.6 ? '发育，破碎块度偏细且方向性强' : cur.jointDevelopment > 0.35 ? '中等发育' : '不发育，易产生大块'}。当前单耗约 <b>${q.toFixed(2)} kg/m³</b>，模型预估 d50≈<b>${Math.round(d50est * 1000)} mm</b>，大块风险指数 <b>${boulderRisk.toFixed(0)}/100</b>。</span>
      </div>`;
      impact.innerHTML = [
        ['硬度等级', hardnessLabel(cur.hardness)],
        ['预估 d50', Math.round(d50est * 1000) + ' mm'],
        ['大块风险', boulderRisk > 35 ? '高' : boulderRisk > 18 ? '中' : '低'],
        ['节理主控方向', `${cur.jointStrike}°`],
      ].map(([k, v]) => `<div class="kv"><div class="k">${k}</div><div class="v" style="font-size:15px">${v}</div></div>`).join('');
    };

    bindFields(root, ctx, refresh);
    offAct?.();
    offAct = onAct(root, (act, el) => {
      if (act === 'go-holes') ctx.go('holes');
      if (act === 'preset') {
        const p = PRESETS[Number(el.dataset.i)];
        ctx.mutate((dd) => { dd.lithology = JSON.parse(JSON.stringify(p.lith)); });
        render();
      }
      if (act === 'color') {
        const c = SWATCHES[Number(el.dataset.i)];
        ctx.mutate((dd) => { dd.lithology.rockColor = [...c] as [number, number, number]; });
        render();
      }
    });
    refresh();
  };
  render();
  return () => offAct?.();
}

function textField(path: string, label: string, value: string): string {
  return `<div class="form-row cols-2" style="grid-template-columns:118px 1fr;margin-bottom:13px">
    <label>${label}</label>
    <input type="text" data-bind="${path}" value="${value.replace(/"/g, '&quot;')}">
  </div>`;
}
