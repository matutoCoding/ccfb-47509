import type { AppCtx } from '../context';
import type { Design, SimResult } from '../../core/types';
import { drawGroupedBars, drawLineChart, drawHeatmap } from '../charts';
import { onAct } from '../fields';
import { runAsync, withNetworkOverrides } from '../../core/runner';
import { buildHoles } from '../../core/design';

interface SweepRow {
  label: string;
  tag: string;
  result: SimResult;
}

const SWEEP_DEFS: { label: string; tag: string; over: Partial<Design['network']> }[] = [
  { label: '齐发 0ms', tag: 'sim0', over: { pattern: 'simultaneous', rowDelayMs: 0, holeDelayMs: 0, waveDir: 1 } },
  { label: '排延 15ms', tag: 'row15', over: { pattern: 'row', rowDelayMs: 15, holeDelayMs: 0 } },
  { label: '排延 25ms', tag: 'row25', over: { pattern: 'row', rowDelayMs: 25, holeDelayMs: 0 } },
  { label: '排延 42ms', tag: 'row42', over: { pattern: 'row', rowDelayMs: 42, holeDelayMs: 0 } },
  { label: '排延 70ms', tag: 'row70', over: { pattern: 'row', rowDelayMs: 70, holeDelayMs: 0 } },
  { label: '排延 110ms', tag: 'row110', over: { pattern: 'row', rowDelayMs: 110, holeDelayMs: 0 } },
  { label: '斜线波 +x', tag: 'wave+', over: { pattern: 'diagonal', rowDelayMs: 42, holeDelayMs: 25, waveDir: 1 } },
  { label: '斜线波 -x', tag: 'wave-', over: { pattern: 'diagonal', rowDelayMs: 42, holeDelayMs: 25, waveDir: -1 } },
];

export function mountComparePage(root: HTMLElement, ctx: AppCtx): () => void {
  let offAct: (() => void) | null = null;
  let cmpRunning = false;
  let sweepRunning = false;
  const cmpResults = new Map<string, SimResult>();
  for (const dd of ctx.state.designs) if (dd.result) cmpResults.set(dd.id, dd.result);
  let sweepRows: SweepRow[] | null = null;
  let sweepBaseId = ctx.current().id;

  const render = () => {
    const designs = ctx.state.designs;
    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>⑦ 设计方案对比 · 延时敏感性实验</h1>
          <div class="sub">勾选多个方案批量无头仿真并对比关键指标；下方以同一台阶扫描 8 种延时策略，直接观察延时改变后爆堆形状、块度、飞石与评分的变化。</div>
        </div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <h2>方案对比 <span class="tag">Compare</span></h2>
        <div class="grid" style="grid-template-columns:minmax(260px,360px) 1fr;gap:18px;align-items:start">
          <div>
            <div class="compare-checks" id="cmpChecks">
              ${designs.map((dd) => `
                <label class="compare-check on"><input type="checkbox" class="cmp-check" value="${dd.id}" checked>
                  <span class="badge ${dd.builtin ? 'builtin' : 'user'}">${dd.builtin ? '测试台阶' : '自定义'}</span>
                  <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${dd.name}</span>
                  ${dd.result ? '<span style="color:var(--green);font-size:11px">已算</span>' : ''}
                </label>`).join('')}
            </div>
            <div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap">
              <label class="view-toggle">计算岩块数
                <select class="ctrl-select" id="cmpCount" style="width:104px">
                  <option value="10000">1 万</option>
                  <option value="25000" selected>2.5 万</option>
                  <option value="50000">5 万</option>
                </select>
              </label>
              <button class="btn primary" data-act="run-compare">▶ 运行所选方案</button>
            </div>
            <div id="cmpProgress"></div>
          </div>
          <div style="min-width:0">
            <div class="table-wrap" id="cmpTableWrap"></div>
          </div>
        </div>
        <div class="two-col-charts" style="margin-top:16px">
          <div class="chart-box"><div class="chart-title">综合评分对比</div><canvas id="cmpScoreChart"></canvas></div>
          <div class="chart-box"><div class="chart-title">飞石距离与警戒半径 (m)</div><canvas id="cmpFlyChart"></canvas></div>
          <div class="chart-box"><div class="chart-title">块度：d50 (mm) 与大块率 (%)</div><canvas id="cmpSizeChart"></canvas></div>
          <div class="chart-box"><div class="chart-title">爆堆形态：宽 Z / 长 X / 峰高 (m)</div><canvas id="cmpPileChart"></canvas></div>
        </div>
      </div>

      <div class="card">
        <h2>延时敏感性实验 <span class="tag">Delay Sensitivity（核心）</span></h2>
        <p class="card-sub">固定台阶、岩性与孔网，仅改变起爆延时策略；每组 ${25000} 岩块无头仿真。重点看：排延 0→25→42→110ms 时堆宽/峰高/大块率/评分的变化，以及 ±x 波浪导致的堆心镜像偏移。</p>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px">
          <label class="view-toggle">基准台阶
            <select class="ctrl-select" id="sweepBase" style="width:300px">
              ${designs.map((dd) => `<option value="${dd.id}" ${dd.id === sweepBaseId ? 'selected' : ''}>${dd.name}</option>`).join('')}
            </select>
          </label>
          <button class="btn primary" data-act="run-sweep">▶ 运行 8 组延时扫描</button>
          <div id="sweepProgress" style="flex:1;min-width:200px"></div>
        </div>
        <div id="sweepResults"></div>
      </div>`;

    // 勾选样式联动
    root.querySelectorAll<HTMLInputElement>('.cmp-check').forEach((cb) => {
      cb.addEventListener('change', () => cb.closest('.compare-check')?.classList.toggle('on', cb.checked));
    });
    root.querySelector<HTMLSelectElement>('#sweepBase')!.addEventListener('change', (e) => { sweepBaseId = (e.target as HTMLSelectElement).value; });

    renderCompareViews();
    if (sweepRows) renderSweepResults();

    offAct?.();
    offAct = onAct(root, async (act) => {
      if (act === 'run-compare' && !cmpRunning) {
        cmpRunning = true;
        const ids = Array.from(root.querySelectorAll<HTMLInputElement>('.cmp-check:checked')).map((cb) => cb.value);
        const count = Number(root.querySelector<HTMLSelectElement>('#cmpCount')!.value);
        const prog = root.querySelector<HTMLElement>('#cmpProgress')!;
        for (let i = 0; i < ids.length; i++) {
          const dd = ctx.state.designs.find((x) => x.id === ids[i]);
          if (!dd) continue;
          prog.innerHTML = `<div class="progress-bar" style="margin:8px 0"><i style="width:${(i / ids.length) * 100}%"></i></div><div class="hint">(${i + 1}/${ids.length}) 正在计算「${dd.name}」…</div>`;
          try {
            const handle = await runAsync(dd, count, (p, stage) => {
              const bar = prog.querySelector<HTMLElement>('i');
              if (bar) bar.style.width = `${((i + p) / ids.length) * 100}%`;
              const t = prog.querySelector<HTMLElement>('.hint');
              if (t) t.textContent = `(${i + 1}/${ids.length}) ${dd.name} · ${stage}`;
            });
            dd.result = handle.result;
            cmpResults.set(dd.id, handle.result);
            await ctx.persistDesign(dd);
            renderCompareViews();
          } catch (e) {
            console.error(e);
            ctx.toast('对比计算失败：' + (e as Error).message, 'err');
          }
        }
        prog.innerHTML = `<div class="hint" style="color:var(--green)">✓ 所选方案计算完成并已保存到 IndexedDB</div>`;
        cmpRunning = false;
      }
      if (act === 'run-sweep' && !sweepRunning) {
        sweepRunning = true;
        const base = ctx.state.designs.find((x) => x.id === sweepBaseId) ?? ctx.current();
        const prog = root.querySelector<HTMLElement>('#sweepProgress')!;
        const box = root.querySelector<HTMLElement>('#sweepResults')!;
        box.innerHTML = '';
        sweepRows = [];
        for (let i = 0; i < SWEEP_DEFS.length; i++) {
          const def = SWEEP_DEFS[i];
          prog.innerHTML = `<div class="progress-bar"><i style="width:${(i / SWEEP_DEFS.length) * 100}%"></i></div><div class="hint">${def.label}（${i + 1}/${SWEEP_DEFS.length}）</div>`;
          try {
            const variant = withNetworkOverrides(base, def.over);
            const handle = await runAsync(variant, 25000);
            sweepRows.push({ label: def.label, tag: def.tag, result: handle.result });
            renderSweepResults();
          } catch (e) {
            console.error(e);
            ctx.toast(`扫描组 ${def.label} 失败：${(e as Error).message}`, 'err');
          }
        }
        prog.innerHTML = `<div class="hint" style="color:var(--green)">✓ 8 组延时扫描完成</div>`;
        sweepRunning = false;
      }
    });
  };

  function selectedRows(): { d: Design; r: SimResult }[] {
    const ids = Array.from(root.querySelectorAll<HTMLInputElement>('.cmp-check')).map((cb) => cb.value);
    const out: { d: Design; r: SimResult }[] = [];
    for (const id of ids) {
      const d = ctx.state.designs.find((x) => x.id === id);
      const r = cmpResults.get(id) ?? d?.result;
      if (d && r) out.push({ d, r });
    }
    return out;
  }

  function renderCompareViews() {
    const wrap = root.querySelector<HTMLElement>('#cmpTableWrap');
    if (!wrap) return;
    const rows = selectedRows();
    if (rows.length === 0) {
      wrap.innerHTML = `<div class="empty-state" style="padding:30px"><div class="big">🗂️</div><div class="hint">勾选方案并运行对比；已有结果的方案会直接显示。</div></div>`;
    } else {
      const best = (key: (r: SimResult) => number) => Math.max(...rows.map((x) => key(x.r)));
      const bestLoad = best((r) => r.metrics.loadingScore);
      wrap.innerHTML = `<table class="data"><thead><tr>
        <th>方案</th><th>岩块</th><th>序列分</th><th>d50<br>(mm)</th><th>大块率<br>%</th><th>飞石<br>m</th><th>警戒R<br>m</th><th>堆宽Z<br>m</th><th>堆长X<br>m</th><th>峰高<br>m</th><th>装载分</th><th>形态分</th>
      </tr></thead><tbody>
      ${rows.map(({ d, r }) => {
        const m = r.metrics;
        const hl = m.loadingScore >= bestLoad && rows.length > 1 ? 'style="background:rgba(95,208,138,.10)"' : '';
        return `<tr ${hl} title="${d.name}">
          <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${d.builtin ? '🏗 ' : '📋 '}${d.name}</td>
          <td>${r.rockCount.toLocaleString()}</td>
          <td class="mono">${m.sequenceScore}</td>
          <td class="mono">${m.d50}</td>
          <td class="mono" style="color:${m.boulderRatio > 10 ? 'var(--red)' : 'inherit'}">${m.boulderRatio}</td>
          <td class="mono" style="color:${m.flyrockMaxDist > 80 ? 'var(--red)' : 'inherit'}">${m.flyrockMaxDist}</td>
          <td class="mono">${m.safetyRadius}</td>
          <td class="mono">${m.pileWidthZ}</td>
          <td class="mono">${m.pileLengthX}</td>
          <td class="mono">${m.pileMaxHeight}</td>
          <td class="mono"><b style="color:var(--accent)">${m.loadingScore}</b></td>
          <td class="mono">${m.shapeScore}</td>
        </tr>`;
      }).join('')}
      </tbody></table>`;
    }

    const labels = rows.map((x) => x.d.name.replace(/^TB-\d+\s*/, '').slice(0, 10));
    const scoreC = root.querySelector<HTMLCanvasElement>('#cmpScoreChart');
    if (scoreC && rows.length) drawGroupedBars(scoreC, labels, [
      { name: '装载', color: '#ff8a3d', values: rows.map((x) => x.r.metrics.loadingScore) },
      { name: '形态', color: '#3ec6e0', values: rows.map((x) => x.r.metrics.shapeScore) },
      { name: '序列', color: '#5fd08a', values: rows.map((x) => x.r.metrics.sequenceScore) },
    ], { normalize: true });
    const flyC = root.querySelector<HTMLCanvasElement>('#cmpFlyChart');
    if (flyC && rows.length) drawGroupedBars(flyC, labels, [
      { name: '飞石最远', color: '#ff5d5d', values: rows.map((x) => x.r.metrics.flyrockMaxDist) },
      { name: '警戒半径', color: '#f5c451', values: rows.map((x) => x.r.metrics.safetyRadius) },
    ]);
    const sizeC = root.querySelector<HTMLCanvasElement>('#cmpSizeChart');
    if (sizeC && rows.length) drawGroupedBars(sizeC, labels, [
      { name: 'd50(mm)', color: '#a78bfa', values: rows.map((x) => x.r.metrics.d50) },
      { name: '大块率(%)', color: '#ff8a3d', values: rows.map((x) => x.r.metrics.boulderRatio) },
    ]);
    const pileC = root.querySelector<HTMLCanvasElement>('#cmpPileChart');
    if (pileC && rows.length) drawGroupedBars(pileC, labels, [
      { name: '堆宽Z', color: '#3ec6e0', values: rows.map((x) => x.r.metrics.pileWidthZ) },
      { name: '堆长X', color: '#5fd08a', values: rows.map((x) => x.r.metrics.pileLengthX) },
      { name: '峰高', color: '#f5c451', values: rows.map((x) => x.r.metrics.pileMaxHeight) },
    ]);
  }

  function renderSweepResults() {
    const box = root.querySelector<HTMLElement>('#sweepResults');
    const rows = sweepRows;
    if (!box || !rows || rows.length === 0) return;
    const rowDefs = SWEEP_DEFS.map((d, i) => ({ ...d, row: rows[i] })).filter((x) => x.row);
    const gapX = [0, 15, 25, 42, 70, 110];
    const rowRows = rowDefs.filter((x) => x.tag.startsWith('row') || x.tag === 'sim0');
    const xMap = new Map(rowRows.map((x) => [Number(x.tag.replace(/\D/g, '') || '0'), x]));
    const xs = gapX.filter((g) => xMap.has(g));
    box.innerHTML = `
      <div class="table-wrap" style="margin-bottom:14px">
        <table class="data"><thead><tr><th>延时策略</th><th>序列分</th><th>装载</th><th>形态</th><th>d50 mm</th><th>大块率%</th><th>堆宽Z m</th><th>堆长X m</th><th>峰高 m</th><th>堆心X m</th><th>飞石 m</th></tr></thead>
        <tbody>
          ${rowDefs.map(({ label, row }) => {
            const m = row.result.metrics;
            let cx = 0;
            if (row.result.landingXZ) { for (let i = 0; i < row.result.rockCount; i++) cx += row.result.landingXZ[i * 2]; cx /= row.result.rockCount; }
            return `<tr><td><b>${label}</b></td><td>${m.sequenceScore}</td><td><b style="color:var(--accent)">${m.loadingScore}</b></td><td>${m.shapeScore}</td><td>${m.d50}</td>
              <td style="color:${m.boulderRatio > 10 ? 'var(--red)' : 'inherit'}">${m.boulderRatio}</td><td>${m.pileWidthZ}</td><td>${m.pileLengthX}</td><td>${m.pileMaxHeight}</td>
              <td style="color:${Math.abs(cx) > 5 ? 'var(--cyan)' : 'inherit'}">${cx.toFixed(1)}</td><td>${m.flyrockMaxDist}</td></tr>`;
          }).join('')}
        </tbody></table>
      </div>
      <div class="two-col-charts">
        <div class="chart-box"><div class="chart-title">评分随排间延时变化</div><canvas id="sweepScoreChart"></canvas></div>
        <div class="chart-box"><div class="chart-title">爆堆尺寸与飞石随排间延时变化</div><canvas id="sweepGeomChart"></canvas></div>
      </div>
      <div class="section-title">关键策略爆堆平面热力图（同比例）</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px" id="sweepThumbs"></div>`;

    const scoreC = root.querySelector<HTMLCanvasElement>('#sweepScoreChart')!;
    drawLineChart(scoreC, xs, [
      { name: '装载分', color: '#ff8a3d', values: xs.map((g) => xMap.get(g)!.row.result.metrics.loadingScore) },
      { name: '形态分', color: '#3ec6e0', values: xs.map((g) => xMap.get(g)!.row.result.metrics.shapeScore) },
      { name: '序列分', color: '#5fd08a', values: xs.map((g) => xMap.get(g)!.row.result.metrics.sequenceScore) },
    ], '分数');
    const geomC = root.querySelector<HTMLCanvasElement>('#sweepGeomChart')!;
    drawLineChart(geomC, xs, [
      { name: '堆宽Z', color: '#3ec6e0', values: xs.map((g) => xMap.get(g)!.row.result.metrics.pileWidthZ) },
      { name: '峰高', color: '#f5c451', values: xs.map((g) => xMap.get(g)!.row.result.metrics.pileMaxHeight) },
      { name: '飞石', color: '#ff5d5d', values: xs.map((g) => xMap.get(g)!.row.result.metrics.flyrockMaxDist) },
    ], '米');

    const thumbBox = root.querySelector<HTMLElement>('#sweepThumbs')!;
    const thumbTags = ['sim0', 'row25', 'row110', 'wave+', 'wave-'];
    const base = ctx.state.designs.find((x) => x.id === sweepBaseId) ?? ctx.current();
    const center = buildHoles(base.bench, base.holes).center;
    for (const tag of thumbTags) {
      const row = rows.find((x) => x.tag === tag);
      if (!row) continue;
      const div = document.createElement('div');
      div.className = 'heat-thumb';
      div.innerHTML = `<div class="ht-title"><span>${row.label}</span><span style="color:var(--muted)">装载 ${row.result.metrics.loadingScore}</span></div><canvas></canvas>`;
      thumbBox.appendChild(div);
      const cv = div.querySelector<HTMLCanvasElement>('canvas')!;
      drawHeatmap(cv, row.result.heatmap, { warningRadius: row.result.metrics.safetyRadius, center, maxD: row.result.metrics.flyrockMaxDist });
    }
  }

  render();
  return () => offAct?.();
}
