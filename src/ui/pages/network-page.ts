import { app } from '../../state';
import { el, card, numberField, toast } from '../dom';
import { designPicker } from '../components';
import { generateHoles } from '../../core/geometry';
import { generatePresetDelays, evaluateNetwork, PRESET_LABELS } from '../../core/network';
import { toeZ } from '../../core/geometry';
import { svgEl } from '../dom';
import type { Design, HoleInfo, NetworkPreset } from '../../core/types';
import type { PageCtx } from '../../main';

const PRESETS: NetworkPreset[] = ['instant', 'seq-x', 'row-delay', 'diagonal'];

export function mountNetworkPage(container: HTMLElement, ctx: PageCtx): () => void {
  const root = el('div', { class: 'page' });
  container.appendChild(root);
  let saveTimer = 0;
  let pickerUnsub: (() => void) | null = null;

  function scheduleSave(): void {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const cur = app.currentDesign();
      if (cur) void app.saveDesign(cur);
    }, 350);
  }

  function render(): void {
    root.innerHTML = '';
    const d: Design = app.currentDesign() ?? app.designs[0];
    if (!d) return;
    const holes = generateHoles(d);
    const net = evaluateNetwork(d.drill.rows, d.drill.columns, d.network.delays);

    root.appendChild(el('div', { class: 'page-head' }, [
      el('div', {}, [
        el('h1', { class: 'page-title', text: '🔗 起爆网路与延时' }),
        el('p', { class: 'page-desc', text: '每个炮孔的绝对延时（ms）决定起爆顺序。修改延时后进入「爆破仿真」即可看到爆堆形状、偏斜与飞石的变化：齐发能量集中但发散远、块度粗；20–120ms 微差接力使爆堆定向集中、破碎更好；间隔过大则爆堆脱节。' }),
      ]),
      el('div', { class: 'page-actions' }, [el('div', {}, [designPicker(() => render())])]),
    ]));

    const layout = el('div', { class: 'grid grid-main-side' });
    root.appendChild(layout);
    const left = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 } });
    const right = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 } });
    layout.append(left, right);

    // ---- 预设与步长 ----
    const presetBtns = el('div', { class: 'btn-group', style: { flexWrap: 'wrap' } }, PRESETS.map((p) =>
      el('button', {
        class: 'btn btn-sm' + (d.network.preset === p ? ' active' : ''),
        attrs: { title: PRESET_LABELS[p] },
        on: { click: () => applyPreset(p) },
        text: PRESET_LABELS[p].split('（')[0],
      })));
    const stepFields = el('div', { class: 'grid grid-2', style: { gap: '0 12px' } }, [
      numberField('逐孔/斜线步长', d.network.stepMs, { min: 1, max: 500, step: 1, unit: 'ms', onInput: (v) => { d.network.stepMs = v; } }),
      numberField('排间延时', d.network.rowDelayMs, { min: 0, max: 1000, step: 5, unit: 'ms', onInput: (v) => { d.network.rowDelayMs = v; } }),
    ]);
    const presetBody = el('div', { class: 'card-body' }, [
      el('div', { class: 'field-label', style: { marginBottom: '8px' }, text: '一键应用延时模式（使用上方步长参数）' }),
      presetBtns,
      el('div', { class: 'section-gap' }),
      stepFields,
      el('div', { class: 'field-hint', style: { marginTop: '8px', lineHeight: 1.6 }, text: '当前模式：' + PRESET_LABELS[d.network.preset] + '。也可在右侧表格逐孔自定义延时，自定义后模式自动变为「自定义」。' }),
    ]);
    left.appendChild(card('起爆模式预设', presetBody));

    // ---- 网路图 ----
    const svgHost = el('div', { class: 'network-svg-wrap', style: { padding: '6px' } });
    const svg = renderNetworkSVG(d, holes, (h) => focusRow(h.id));
    svgHost.appendChild(svg);
    left.appendChild(card('起爆网路图（箭头=起爆顺序，颜色=延时高低，点击孔位定位表格）', svgHost));

    // ---- 质量评估 ----
    const qPct = Math.round(net.quality * 100);
    const qColor = net.quality > 0.8 ? 'var(--green)' : net.quality > 0.5 ? 'var(--accent-hi)' : 'var(--red)';
    const qualityBody = el('div', { class: 'card-body' }, [
      el('div', { class: 'flex-between' }, [
        el('span', { class: 'field-label', text: '延时协同质量（驱动块度/抛掷模型）' }),
        el('span', { class: 'mono', style: { color: qColor, fontWeight: 700 }, text: qPct + '%' }),
      ]),
      el('div', { class: 'timeline', style: { marginTop: '8px' } }, [el('div', { class: 'timeline-fill', style: { width: qPct + '%', background: qColor } })]),
      el('dl', { class: 'kv-list', style: { marginTop: '12px' } }, [
        el('dt', { text: '延时组数' }), el('dd', { text: String(new Set(Object.values(d.network.delays)).size) + ' 组' }),
        el('dt', { text: '组间中位间隔' }), el('dd', { text: net.medianGapMs + ' ms' }),
        el('dt', { text: '网路总延期' }), el('dd', { text: net.totalMs + ' ms' }),
        el('dt', { text: '起爆顺序数' }), el('dd', { text: holes.length + ' 孔' }),
      ]),
      el('div', { class: 'field-hint mt-12', style: { lineHeight: 1.7 }, html: qualityAdvice(net) }),
    ]);
    right.appendChild(card('网路质量评估', qualityBody));

    // ---- 延时编辑表 ----
    const tableHost = el('div', { class: 'table-wrap', style: { maxHeight: '430px' } });
    tableHost.appendChild(buildDelayTable(d, holes, (id, v) => editDelay(id, v), (id) => focusRow(id)));
    const tableCard = card(`逐孔延时编辑（${holes.length} 孔）`, tableHost);
    right.appendChild(tableCard);

    const actionBody = el('div', { class: 'card-body', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
      el('button', { class: 'btn btn-primary btn-lg', on: { click: async () => { await app.saveDesign(d); toast('网路已保存，开始仿真', 'ok'); ctx.navigate('sim'); } } }, ['💥 用此网路进入爆破仿真']),
      el('button', { class: 'btn', on: { click: async () => { await app.saveDesign(d); toast('已保存到 IndexedDB', 'ok'); } } }, ['💾 保存网路']),
    ]);
    right.appendChild(card('应用', actionBody));

    // 行聚焦映射
    rowRefs.clear();
    root.querySelectorAll<HTMLInputElement>('input[data-delay-id]').forEach((inp) => {
      rowRefs.set(inp.dataset.delayId!, inp);
    });

    root.querySelectorAll('select').forEach((s) => {
      const u = (s as HTMLSelectElement & { __unsub?: () => void }).__unsub;
      if (u) pickerUnsub = u;
    });

    function applyPreset(p: NetworkPreset): void {
      d.network.preset = p;
      d.network.delays = generatePresetDelays(p, d.drill.rows, d.drill.columns, { stepMs: d.network.stepMs, rowDelayMs: d.network.rowDelayMs });
      void app.saveDesign(d).then(() => { toast(`已应用「${PRESET_LABELS[p]}」`, 'ok'); render(); });
    }

    function editDelay(id: string, v: number): void {
      d.network.delays[id] = Math.max(0, Math.round(v));
      d.network.preset = 'custom';
      scheduleSave();
      // 局部刷新：排序号 + 图 + 质量（不重建表格以免焦点丢失）
      const order = generateHoles(d);
      for (const h of order) {
        const rankEl = document.getElementById(`rank-${h.id}`);
        if (rankEl) rankEl.textContent = '#' + (h.order + 1);
      }
      svgHost.innerHTML = '';
      svgHost.appendChild(renderNetworkSVG(d, order, (hid) => focusRow(hid.id)));
      // 质量卡数值简单更新：整卡重渲染代价小，但会丢失? 质量卡在右侧上方不在表格内，可重建 right 第一卡——为简单起见更新文本节点
      updateQualityLive();
    }

    function updateQualityLive(): void {
      const nq = evaluateNetwork(d.drill.rows, d.drill.columns, d.network.delays);
      const qPct = Math.round(nq.quality * 100);
      const fill = root.querySelector('.timeline-fill') as HTMLElement | null;
      if (fill) { fill.style.width = qPct + '%'; fill.style.background = nq.quality > 0.8 ? 'var(--green)' : nq.quality > 0.5 ? 'var(--accent-hi)' : 'var(--red)'; }
    }

    function focusRow(id: string): void {
      const inp = rowRefs.get(id);
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); inp.select(); }
    }
  }

  const rowRefs = new Map<string, HTMLInputElement>();
  render();
  return () => { window.clearTimeout(saveTimer); pickerUnsub?.(); };
}

function qualityAdvice(net: ReturnType<typeof evaluateNetwork>): string {
  if (net.nearInstant) return '⚠ 近似齐发：应力波叠加强、抛速与发散大，飞石风险高、块度偏粗；建议改为 25–75ms 微差。';
  if (net.quality > 0.8) return '✓ 微差间隔处于 20–130ms 理想窗口：先爆孔提供自由面接力，后爆孔定向推进，爆堆集中、破碎充分。';
  if (net.medianGapMs < 15) return '间隔过小，接近齐发效果，建议增大步长到 20ms 以上。';
  if (net.medianGapMs > 300) return '间隔过大：先后爆堆协同减弱，可能出现分层/脱节，建议缩短到 150ms 以内。';
  return '间隔基本可用，可结合爆堆分析微调步长观察形状变化。';
}

function buildDelayTable(d: Design, holes: HoleInfo[], onEdit: (id: string, v: number) => void, onFocus: (id: string) => void): HTMLTableElement {
  const maxD = Math.max(1, ...Object.values(d.network.delays));
  return el('table', { class: 'data' }, [
    el('thead', {}, [el('tr', {}, ['顺序', '孔号', '排/列', 'x', 'z', '延时 (ms)', '相对色'].map((t, i) => el('th', { class: i >= 3 && i <= 4 ? 'num' : '', text: t })))]),
    el('tbody', {}, holes.map((h) => {
      const v = d.network.delays[h.id] ?? 0;
      const inp = el('input', {
        attrs: { type: 'number', min: '0', max: '100000', step: '1', 'data-delay-id': h.id },
        value: String(v),
        on: { input: () => { const val = parseFloat((inp as HTMLInputElement).value); if (Number.isFinite(val)) onEdit(h.id, val); } },
      }) as HTMLInputElement;
      inp.addEventListener('focus', () => onFocus(h.id));
      const t = v / maxD;
      const dot = el('span', { style: { display: 'inline-block', width: '12px', height: '12px', borderRadius: '50%', background: `hsl(${42 - 40 * t},92%,${58 - 10 * t}%)`, border: '1px solid rgba(0,0,0,.5)' } });
      return el('tr', { dataset: { rowId: h.id } }, [
        el('td', { class: 'num mono', id: `rank-${h.id}`, text: '#' + (h.order + 1) }),
        el('td', { class: 'mono', text: h.id }),
        el('td', { class: 'num', text: `${h.row}/${h.col}` }),
        el('td', { class: 'num mono', text: h.x.toFixed(1) }),
        el('td', { class: 'num mono', text: h.z.toFixed(1) }),
        el('td', {}, [inp]),
        el('td', {}, [dot]),
      ]);
    })),
  ]) as HTMLTableElement;
}

/** 专用网路 SVG：底图要素 + 顺序箭头连线 + 延时热力节点 + 顺序号 */
function renderNetworkSVG(d: Design, holes: HoleInfo[], onClick: (h: HoleInfo) => void): SVGSVGElement {
  const bench = d.bench;
  const toe = toeZ(bench);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const h of holes) { minX = Math.min(minX, h.x); maxX = Math.max(maxX, h.x); minZ = Math.min(minZ, h.z); maxZ = Math.max(maxZ, h.z); }
  minX -= d.drill.holeSpacing + 5; maxX += d.drill.holeSpacing + 5;
  minZ = minZ - d.drill.rowSpacing - 3;
  maxZ = toe + 7;

  const W = 820, H = 520, P = 46;
  const s = Math.min((W - P * 2) / (maxX - minX), (H - P * 2) / (maxZ - minZ));
  const OX = (x: number) => P + (x - minX) * s + ((W - P * 2) - (maxX - minX) * s) / 2;
  const OY = (z: number) => H - P - (z - minZ) * s + ((H - P * 2) - (maxZ - minZ) * s) / 2;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'network-svg', style: 'width:100%;height:auto' });
  svg.innerHTML = `<defs><marker id="net-arrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#f59e0b"/></marker></defs>`;

  // 区域
  svg.appendChild(svgEl('rect', { x: OX(minX), y: OY(0), width: (maxX - minX) * s, height: OY(minZ) - OY(0), fill: '#16202e' }));
  svg.appendChild(svgEl('rect', { x: OX(minX), y: OY(toe), width: (maxX - minX) * s, height: OY(0) - OY(toe), fill: '#2b261d' }));
  svg.appendChild(svgEl('rect', { x: OX(minX), y: OY(maxZ), width: (maxX - minX) * s, height: OY(toe) - OY(maxZ), fill: '#121a26' }));
  // 坡顶/坡脚
  svg.appendChild(svgEl('line', { x1: OX(minX), y1: OY(0), x2: OX(maxX), y2: OY(0), stroke: '#fbbf24', 'stroke-width': 1.6, 'stroke-dasharray': '7 5' }));
  svg.appendChild(svgEl('line', { x1: OX(minX), y1: OY(toe), x2: OX(maxX), y2: OY(toe), stroke: '#7dd3fc', 'stroke-width': 1.6 }));

  // 顺序连线（按 order）
  const ordered = [...holes].sort((a, b) => a.order - b.order);
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1], b = ordered[i];
    svg.appendChild(svgEl('line', {
      class: 'net-edge flow',
      x1: OX(a.x), y1: OY(a.z), x2: OX(b.x), y2: OY(b.z),
      'stroke-width': 1.6, opacity: 0.75, 'marker-end': 'url(#net-arrow)',
    }));
  }

  const maxD = Math.max(1, ...Object.values(d.network.delays));
  for (const h of holes) {
    const cx = OX(h.x), cy = OY(h.z);
    const t = (d.network.delays[h.id] ?? 0) / maxD;
    const color = `hsl(${42 - 40 * t},92%,${58 - 10 * t}%)`;
    const g = svgEl('g', { class: 'net-node' });
    g.addEventListener('click', () => onClick(h));
    g.appendChild(svgEl('circle', { cx, cy, r: 13, fill: 'transparent' }));
    g.appendChild(svgEl('circle', { cx, cy, r: 7, fill: color, stroke: '#0b0f16', 'stroke-width': 1.6 }));
    // 顺序号徽章
    g.appendChild(svgEl('circle', { cx: cx + 9, cy: cy - 9, r: 8, fill: '#0b0f16', stroke: color, 'stroke-width': 1.2 }));
    g.appendChild(svgEl('text', { x: cx + 9, y: cy - 6.5, fill: '#e6edf6', 'font-size': 9, 'font-weight': 700, 'text-anchor': 'middle' }, [document.createTextNode(String(h.order + 1))] as unknown as SVGElement[]));
    // 延时标签
    g.appendChild(svgEl('text', { x: cx, y: cy + 22, fill: '#9fb0c6', 'font-size': 10, 'text-anchor': 'middle' }, [document.createTextNode(`${d.network.delays[h.id] ?? 0}ms`)] as unknown as SVGElement[]));
    svg.appendChild(g);
  }

  svg.appendChild(svgEl('text', { x: W - 12, y: H - 10, fill: '#94a3b8', 'font-size': 12, 'text-anchor': 'end' }, [document.createTextNode('箭头方向 = 起爆推进顺序 · 节点颜色越红延时越大')] as unknown as SVGElement[]));
  return svg;
}
