import type { AppCtx } from '../context';
import type { HolePatternConfig } from '../../core/types';
import { sliderHtml, numberHtml, bindFields, onAct } from '../fields';
import { drawPlan } from '../schematic';
import { chargeLengthM } from '../../core/design';

const PATTERN_PRESETS: { name: string; p: Partial<HolePatternConfig> }[] = [
  { name: 'Φ140 中孔', p: { spacing: 3.0, rowSpacing: 2.8, diameter: 140, subdrill: 1.0, chargeKg: 72, stemming: 2.6, rows: 4, cols: 10, frontBurden: 2.8 } },
  { name: 'Φ165 标准中深孔', p: { spacing: 3.4, rowSpacing: 3.2, diameter: 165, subdrill: 1.2, chargeKg: 95, stemming: 3.2, rows: 5, cols: 11, frontBurden: 3.0 } },
  { name: 'Φ200 大孔径', p: { spacing: 3.6, rowSpacing: 3.4, diameter: 200, subdrill: 1.5, chargeKg: 160, stemming: 3.8, rows: 6, cols: 12, frontBurden: 3.2 } },
];

export function mountHolesPage(root: HTMLElement, ctx: AppCtx): () => void {
  let offAct: (() => void) | null = null;

  const render = () => {
    const d = ctx.current();
    const p = d.holes;
    const chargeLen = chargeLengthM(p.chargeKg, p.diameter);
    const holeDepth = d.bench.height + p.subdrill;
    const q = p.chargeKg / (p.spacing * p.rowSpacing * d.bench.height);
    const holeCount = p.rows * p.cols;
    const totalCharge = holeCount * p.chargeKg;
    const width = p.cols * p.spacing;
    const depth = p.frontBurden + (p.rows - 1) * p.rowSpacing + p.rowSpacing / 2;
    const chargeFit = chargeLen + p.stemming <= holeDepth + 0.4;

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>③ 炮孔网参数</h1>
          <div class="sub">设置孔距（沿走向 x）、排距（沿推进方向 z）、孔径、超深、单孔装药量与填塞长度。孔网决定爆区体积、单耗与块度上限；所有参数实时驱动俯视示意图与后续仿真。</div>
        </div>
        <div class="actions">
          <button class="btn" data-act="go-network">下一步：起爆网路 →</button>
          <button class="btn primary" data-act="go-sim">▶ 去仿真</button>
        </div>
      </div>
      <div class="grid grid-form-view">
        <div class="card">
          <h2>孔网布置 <span class="tag">Drill Pattern</span></h2>
          <p class="card-sub">行数沿 z（第 0 排为最前排，靠近坡顶线）；列数沿 x。</p>
          <div class="preset-row">
            ${PATTERN_PRESETS.map((pp, i) => `<button class="preset-btn" data-act="pattern-preset" data-i="${i}">${pp.name}</button>`).join('')}
          </div>
          ${sliderHtml('holes.rows', '行数（排数）', 2, 8, 1, p.rows, ' 排')}
          ${sliderHtml('holes.cols', '每排孔数', 3, 14, 1, p.cols, ' 孔')}
          ${sliderHtml('holes.spacing', '孔距 a（沿 x）', 2.0, 6.0, 0.1, p.spacing, ' m')}
          ${sliderHtml('holes.rowSpacing', '排距 b（沿 z）', 2.0, 5.0, 0.1, p.rowSpacing, ' m')}
          ${sliderHtml('holes.frontBurden', '前排距坡顶线', 1.5, 5.0, 0.1, p.frontBurden, ' m')}
          ${sliderHtml('holes.offsetX', '孔网 x 偏移', -12, 12, 0.5, p.offsetX, ' m')}
          <h2 style="margin-top:18px">钻孔与装药</h2>
          ${sliderHtml('holes.diameter', '炮孔直径', 90, 250, 5, p.diameter, ' mm')}
          ${sliderHtml('holes.subdrill', '超深', 0, 3, 0.1, p.subdrill, ' m')}
          ${numberHtml('holes.chargeKg', '单孔装药量', 20, 260, 1, p.chargeKg, ' kg')}
          ${sliderHtml('holes.stemming', '填塞长度', 1.5, 5.0, 0.1, p.stemming, ' m')}
          <div id="holesWarnings"></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
          <div class="metric-grid" style="grid-template-columns:repeat(2,1fr)">
            <div class="metric cyan"><div class="m-label">炮孔总数</div><div class="m-value">${holeCount}<span class="m-unit">个</span></div><div class="m-sub">${p.rows} 排 × ${p.cols} 孔</div></div>
            <div class="metric accent"><div class="m-label">总装药量</div><div class="m-value">${(totalCharge / 1000).toFixed(1)}<span class="m-unit">t</span></div><div class="m-sub">铵油炸药当量</div></div>
            <div class="metric ${q > 0.8 ? 'red' : q < 0.35 ? 'yellow' : 'green'}"><div class="m-label">炸药单耗 q</div><div class="m-value">${q.toFixed(2)}<span class="m-unit">kg/m³</span></div><div class="m-sub">合理区间 0.35–0.80</div></div>
            <div class="metric"><div class="m-label">单孔装药长度</div><div class="m-value">${chargeLen.toFixed(1)}<span class="m-unit">m</span></div><div class="m-sub">孔深 ${holeDepth.toFixed(1)}m · 填塞 ${p.stemming}m</div></div>
            <div class="metric"><div class="m-label">孔网控制宽度</div><div class="m-value">${width.toFixed(1)}<span class="m-unit">m</span></div><div class="m-sub">沿走向 / 台阶长 ${d.bench.crestLength}m</div></div>
            <div class="metric"><div class="m-label">孔网控制深度</div><div class="m-value">${depth.toFixed(1)}<span class="m-unit">m</span></div><div class="m-sub">沿推进 / 台宽 ${d.bench.benchWidth}m</div></div>
          </div>
          <div class="card">
            <h2>孔网俯视图（延时着色在网路页编辑）</h2>
            <canvas id="planCanvas" class="canvas-fill"></canvas>
          </div>
        </div>
      </div>`;

    const plan = root.querySelector<HTMLCanvasElement>('#planCanvas')!;
    const warnBox = root.querySelector<HTMLElement>('#holesWarnings')!;
    const warns: string[] = [];
    if (!chargeFit) warns.push(`装药段 ${chargeLen.toFixed(1)}m + 填塞 ${p.stemming}m 超过孔深 ${holeDepth.toFixed(1)}m，请减小装药量或加大超深/孔径。`);
    if (q > 0.85) warns.push(`单耗 ${q.toFixed(2)} kg/m³ 偏高，飞石与振动风险增大，建议降低单孔药量或加大孔网。`);
    if (q < 0.3) warns.push(`单耗 ${q.toFixed(2)} kg/m³ 偏低，可能破碎不足、大块增多，建议加大装药量或缩小孔网。`);
    if (width > d.bench.crestLength - 4) warns.push(`孔网宽度 ${width.toFixed(1)}m 超出台阶走向安全范围。`);
    if (depth > d.bench.benchWidth - 1) warns.push(`孔网深度 ${depth.toFixed(1)}m 超出台阶顶面宽度。`);
    if (warns.length === 0) warns.push(`孔网参数与台阶几何匹配，装药结构在孔深范围内。`);
    warnBox.innerHTML = warns.map((w, i) => `<div class="warn-line ${i < warns.length - 1 ? (w.includes('超过') || w.includes('偏高') || w.includes('偏低') || w.includes('超出') ? 'err-line' : '') : 'ok-line'}">⚠ ${w}</div>`).join('');

    const redraw = () => drawPlan(plan, ctx.current());
    bindFields(root, ctx, redraw);
    redraw();

    offAct?.();
    offAct = onAct(root, (act, el) => {
      if (act === 'go-network') ctx.go('network');
      if (act === 'go-sim') ctx.go('sim');
      if (act === 'pattern-preset') {
        const preset = PATTERN_PRESETS[Number(el.dataset.i)].p;
        ctx.mutate((dd) => { Object.assign(dd.holes, preset); });
        render();
      }
    });
  };

  render();
  return () => offAct?.();
}
