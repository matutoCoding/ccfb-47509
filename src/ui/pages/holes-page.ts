import { app } from '../../state';
import { el, card, numberField, toast } from '../dom';
import { designPicker } from '../components';
import { generateHoles, blastedRockVolume } from '../../core/geometry';
import { generatePresetDelays } from '../../core/network';
import { renderHolePlanSVG } from '../hole-plan';
import type { Design } from '../../core/types';
import type { PageCtx } from '../../main';

export function mountHolesPage(container: HTMLElement, ctx: PageCtx): () => void {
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
    if (!d) { root.appendChild(el('div', { class: 'empty-state', text: '暂无设计方案' })); return; }

    // 页头
    const head = el('div', { class: 'page-head' }, [
      el('div', {}, [
        el('h1', { class: 'page-title', text: '🎯 炮孔布置' }),
        el('p', { class: 'page-desc', text: '设定排距、孔距、孔径、超深与单孔装药量，孔位按台阶坐标系确定性生成。修改排数/孔数后起爆网路会自动补齐新孔延时；所有参数实时保存到 IndexedDB。' }),
      ]),
    ]);
    const pickerWrap = el('div', {}, [designPicker(() => render())]);
    head.appendChild(el('div', { class: 'page-actions' }, [pickerWrap]));
    root.appendChild(head);

    const layout = el('div', { class: 'grid grid-main-side' });
    root.appendChild(layout);

    const left = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 } });
    const right = el('div', { style: { position: 'sticky', top: '0', display: 'flex', flexDirection: 'column', gap: '14px' } });
    layout.append(left, right);

    // ---- 台阶/岩性选择 ----
    const benchSel = el('select', { on: { change: () => {
      const b = app.benchById((benchSel as HTMLSelectElement).value);
      if (b) { d.benchId = b.id; d.bench = structuredClone(b); void app.saveDesign(d); render(); }
    } } }, app.benches.map((b) => el('option', { attrs: { value: b.id, selected: b.id === d.benchId ? true : undefined }, text: b.name }))) as HTMLSelectElement;
    benchSel.value = d.benchId;
    const lithoSel = el('select', { on: { change: () => {
      const l = app.lithoById((lithoSel as HTMLSelectElement).value);
      if (l) { d.lithologyId = l.id; d.lithology = structuredClone(l); void app.saveDesign(d); render(); }
    } } }, app.lithologies.map((l) => el('option', { attrs: { value: l.id, selected: l.id === d.lithologyId ? true : undefined }, text: l.name }))) as HTMLSelectElement;
    lithoSel.value = d.lithologyId;

    // ---- 孔网参数 ----
    const paramBody = el('div', { class: 'card-body' }, [
      el('div', { class: 'grid grid-2', style: { gap: '0 14px' } }, [
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: '关联台阶（切换会更新几何快照）' }), benchSel]),
        el('label', { class: 'field' }, [el('span', { class: 'field-label', text: '关联岩性（切换会更新破碎参数）' }), lithoSel]),
      ]),
      el('div', { class: 'grid grid-3', style: { gap: '0 14px' } }, [
        numberField('排数（沿 z）', d.drill.rows, { min: 1, max: 8, step: 1, onInput: (v) => { d.drill.rows = Math.round(v); reconcile(d); scheduleSave(); refreshPlan(); } }),
        numberField('每排孔数（沿 x）', d.drill.columns, { min: 1, max: 16, step: 1, onInput: (v) => { d.drill.columns = Math.round(v); reconcile(d); scheduleSave(); refreshPlan(); } }),
        numberField('排距', d.drill.rowSpacing, { min: 1.5, max: 8, step: 0.1, unit: 'm', onInput: (v) => { d.drill.rowSpacing = v; scheduleSave(); refreshPlan(); refreshSummary(); } }),
        numberField('孔距', d.drill.holeSpacing, { min: 1.5, max: 8, step: 0.1, unit: 'm', onInput: (v) => { d.drill.holeSpacing = v; scheduleSave(); refreshPlan(); refreshSummary(); } }),
        numberField('孔径', d.drill.holeDiameter, { min: 50, max: 250, step: 5, unit: 'mm', onInput: (v) => { d.drill.holeDiameter = v; scheduleSave(); } }),
        numberField('超深', d.drill.subdrill, { min: 0, max: 4, step: 0.1, unit: 'm', hint: '孔底低于坡脚标高', onInput: (v) => { d.drill.subdrill = v; scheduleSave(); refreshSummary(); } }),
        numberField('单孔装药量', d.drill.chargePerHole, { min: 5, max: 200, step: 1, unit: 'kg', onInput: (v) => { d.drill.chargePerHole = v; scheduleSave(); refreshSummary(); } }),
        numberField('填塞长度', d.drill.stemLength, { min: 0.5, max: 8, step: 0.1, unit: 'm', onInput: (v) => { d.drill.stemLength = v; scheduleSave(); } }),
        numberField('孔网 x 偏移', d.drill.xOffset, { min: -20, max: 20, step: 0.5, unit: 'm', onInput: (v) => { d.drill.xOffset = v; scheduleSave(); refreshPlan(); } }),
      ]),
    ]);
    left.appendChild(card('孔网设计参数', paramBody));

    // ---- 平面图 ----
    const planHost = el('div', { class: 'network-svg-wrap', style: { padding: '6px' } });
    const holes = generateHoles(d);
    planHost.appendChild(renderHolePlanSVG(d, holes, { showDimensions: true }));
    left.appendChild(card('孔位平面布置（点击孔位可到网路页编辑延时）', planHost,
      el('button', { class: 'btn btn-cyan btn-sm', on: { click: () => ctx.navigate('network') } }, ['🔗 编辑起爆网路'])));

    // ---- 明细表 ----
    const tableWrap = el('div', { class: 'table-wrap', style: { maxHeight: '380px' } });
    tableWrap.appendChild(buildHoleTable(d));
    left.appendChild(card(`炮孔明细表（${holes.length} 孔）`, tableWrap,
      el('button', { class: 'btn btn-ghost btn-sm', on: { click: () => ctx.navigate('network') } }, ['延时在网路页编辑 →'])));

    // ---- 右侧指标 ----
    const summaryBody = el('div', { class: 'card-body' });
    right.appendChild(card('孔网工程指标', summaryBody));
    const actionBody = el('div', { class: 'card-body', style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
      el('button', { class: 'btn btn-primary btn-lg', on: { click: async () => { await app.saveDesign(d); toast('方案已保存', 'ok'); ctx.navigate('sim'); } } }, ['💥 进入爆破仿真']),
      el('button', { class: 'btn btn-cyan', on: { click: () => ctx.navigate('network') } }, ['🔗 编辑起爆顺序与延时']),
      el('button', { class: 'btn', on: { click: async () => { await app.saveDesign(d); toast('方案已保存到 IndexedDB', 'ok'); } } }, ['💾 立即保存方案']),
    ]);
    right.appendChild(card('下一步', actionBody));

    function refreshSummary(): void {
      const hs = generateHoles(d);
      const vol = blastedRockVolume(d, hs);
      const perHole = d.drill.rowSpacing * d.drill.holeSpacing * (d.bench.height + d.drill.subdrill);
      const pf = d.drill.chargePerHole / perHole;
      summaryBody.innerHTML = '';
      summaryBody.appendChild(el('dl', { class: 'kv-list' }, [
        dt('炮孔总数'), dd(String(hs.length) + ' 个'),
        dt('总装药量'), dd((hs.length * d.drill.chargePerHole).toLocaleString() + ' kg'),
        dt('单孔爆破体积'), dd(perHole.toFixed(1) + ' m³'),
        dt('炸药单耗'), dd(pf.toFixed(3) + ' kg/m³'),
        dt('爆破总体积'), dd(Math.round(vol).toLocaleString() + ' m³'),
        dt('孔深'), dd((d.bench.height + d.drill.subdrill).toFixed(1) + ' m'),
        dt('雷管/延时组'), dd(String(new Set(Object.values(d.network.delays)).size) + ' 组'),
      ]));
      const pfTag = pf < 0.25 ? '偏低（可能破碎不足、大块多）' : pf > 0.55 ? '偏高（飞石与振动风险大）' : '处于台阶爆破常用区间 0.25–0.55';
      summaryBody.appendChild(el('div', { class: 'field-hint mt-12', style: { fontSize: '12px', lineHeight: 1.6 }, text: '单耗评价：' + pfTag }));
    }
    function refreshPlan(): void {
      planHost.innerHTML = '';
      planHost.appendChild(renderHolePlanSVG(d, generateHoles(d), { showDimensions: true }));
      // 明细表行数变化时重建
      tableWrap.innerHTML = '';
      tableWrap.appendChild(buildHoleTable(d));
      refreshSummary();
    }
    refreshSummary();

    // 记录 picker 订阅清理
    const sel = root.querySelector('select') as HTMLSelectElement | null;
    // designPicker 内的 select 是 .design-picker select；取最后一个? 简单起见查找带 __unsub
    root.querySelectorAll('select').forEach((s) => {
      const u = (s as HTMLSelectElement & { __unsub?: () => void }).__unsub;
      if (u) pickerUnsub = u;
    });
    void sel;
  }

  render();

  return () => {
    window.clearTimeout(saveTimer);
    pickerUnsub?.();
  };
}

function dt(text: string): HTMLElement { return el('dt', { text }); }
function dd(text: string): HTMLElement { return el('dd', { text }); }

function buildHoleTable(d: Design): HTMLTableElement {
  const holes = generateHoles(d);
  const table = el('table', { class: 'data' }, [
    el('thead', {}, [el('tr', {}, ['孔号', '排 r', '列 c', 'x (m)', 'z (m)', '孔深 (m)', '装药 (kg)', '延时 (ms)', '顺序'].map((t, i) => el('th', { class: i >= 3 ? 'num' : '', text: t })))]),
    el('tbody', {}, holes.map((h) => el('tr', {}, [
      el('td', { class: 'mono', text: h.id }),
      el('td', { class: 'num', text: String(h.row) }),
      el('td', { class: 'num', text: String(h.col) }),
      el('td', { class: 'num mono', text: h.x.toFixed(2) }),
      el('td', { class: 'num mono', text: h.z.toFixed(2) }),
      el('td', { class: 'num mono', text: h.depth.toFixed(1) }),
      el('td', { class: 'num mono', text: String(h.charge) }),
      el('td', { class: 'num mono', text: String(h.delayMs) }),
      el('td', { class: 'num', text: '#' + (h.order + 1) }),
    ]))),
  ]) as HTMLTableElement;
  return table;
}

/** 行列数变化后调和网路延时：预设模式重新生成；自定义保留旧值并补新孔 */
function reconcile(d: Design): void {
  const { rows, columns } = d.drill;
  d.network.delays = generatePresetDelays(d.network.preset, rows, columns, {
    stepMs: d.network.stepMs,
    rowDelayMs: d.network.rowDelayMs,
    current: d.network.delays,
  });
  if (d.network.preset !== 'custom') d.network.preset = d.network.preset;
}
