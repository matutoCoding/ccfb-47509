import { app } from '../../state';
import { el, card } from '../dom';
import { designPicker, runWithProgress, metricCard } from '../components';
import { drawGradationChart, drawProfileChart, drawPlanView } from '../charts';
import { buildInsights } from '../insights';
import type { SimRun } from '../../core/types';
import type { PageCtx } from '../../main';

export function mountAnalysisPage(container: HTMLElement, ctx: PageCtx): () => void {
  const root = el('div', { class: 'page' });
  container.appendChild(root);
  let pickerUnsub: (() => void) | null = null;
  let resizeHandler: (() => void) | null = null;
  let lastRun: SimRun | null = null;

  root.appendChild(el('div', { class: 'page-head' }, [
    el('div', {}, [
      el('h1', { class: 'page-title', text: '📊 爆堆分析' }),
      el('p', { class: 'page-desc', text: '对当前方案运行 5 万岩块破碎抛掷仿真并统计：飞石最远距离与警戒范围、爆堆长宽高/剖面/休止坡、块度分布（质量级 Rosin-Rammler）、大块率与松散系数。仿真结果由同一套物理核心无头复算，与仿真页完全一致。' }),
    ]),
    el('div', { class: 'page-actions' }, [
      el('div', {}, [designPicker(() => { load(false); })]),
      el('button', { class: 'btn btn-cyan', on: { click: () => ctx.navigate('compare') } }, ['⚖️ 方案对比']),
      el('button', { class: 'btn btn-primary', on: { click: () => load(true) } }, ['↻ 重新分析']),
    ]),
  ]));

  const host = el('div');
  root.appendChild(host);

  async function load(force: boolean): Promise<void> {
    const d = app.currentDesign();
    if (!d) { host.innerHTML = ''; host.appendChild(el('div', { class: 'empty-state', text: '请先选择或创建方案' })); return; }
    host.innerHTML = '';
    const prog = el('div');
    host.appendChild(prog);
    try {
      const run = await runWithProgress(prog, d, { force, title: `分析「${d.name}」` });
      lastRun = run;
      renderResult(run);
    } catch (e) {
      prog.innerHTML = '';
      prog.appendChild(el('div', { class: 'empty-state' }, [el('div', { class: 'es-ico', text: '⚠️' }), el('div', { text: '分析失败：' + (e instanceof Error ? e.message : String(e)) })]));
    }
  }

  function renderResult(run: SimRun): void {
    const r = run.result;
    const d = run.design;
    host.innerHTML = '';

    // 指标卡
    const metrics = el('div', { class: 'metric-grid', style: { gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', marginBottom: '14px' } }, [
      metricCard('飞石最远距离', r.flyrockMax.toFixed(1), 'm', `P99 ${r.flyrockP99.toFixed(1)}m（相对爆破区块）`, 'red'),
      metricCard('建议警戒半径', String(r.warningRadius), 'm', `飞石 × ${r.warningFactor} 并取整`, 'accent'),
      metricCard('爆堆长度（走向 x）', r.pileLengthX.toFixed(1), 'm', `长宽比 ${r.aspectRatio.toFixed(2)}`, 'cyan'),
      metricCard('爆堆宽度（抛掷 z）', r.pileWidthZ.toFixed(1), 'm', `质心坡脚前 ${r.centroidToeOffset >= 0 ? '+' : ''}${r.centroidToeOffset.toFixed(1)}m`, 'cyan'),
      metricCard('最大堆高', r.pileMaxHeight.toFixed(1), 'm', `前坡 ${r.frontSlopeAngle.toFixed(0)}° / 后坡 ${r.backSlopeAngle.toFixed(0)}°`, ''),
      metricCard('爆堆体积 / 松散系数', Math.round(r.pileVolume).toLocaleString(), 'm³', `松散系数 ${r.swellFactor.toFixed(2)}`, 'green'),
      metricCard('P50 粒径（质量）', String(Math.round(r.gradation.p50 * 1000)), 'mm', `P80 ${Math.round(r.gradation.p80 * 1000)}mm`, ''),
      metricCard('大块率 (>1.0m)', (r.gradation.oversizeRate * 100).toFixed(1), '%', `RR n=${r.gradation.rrN.toFixed(2)}, xc=${(r.gradation.rrXc * 1000).toFixed(0)}mm`, r.gradation.oversizeRate > 0.25 ? 'red' : r.gradation.oversizeRate > 0.08 ? 'accent' : 'green'),
    ]);
    host.appendChild(metrics);

    // 图表行
    const charts = el('div', { class: 'grid grid-2', style: { marginBottom: '14px' } }, [
      card('块度分布统计（质量加权柱状 + 累计通过曲线）', (() => {
        const c = el('canvas', { class: 'canvas-chart' }) as HTMLCanvasElement;
        requestAnimationFrame(() => drawGradationChart(c, r.gradation));
        return c;
      })()),
      card('爆堆纵剖面（过质心，含原台阶地形与坡脚）', (() => {
        const c = el('canvas', { class: 'canvas-chart' }) as HTMLCanvasElement;
        requestAnimationFrame(() => drawProfileChart(c, d, r));
        return c;
      })()),
    ]);
    host.appendChild(charts);

    // 平面图 + 解读
    const bottom = el('div', { class: 'grid grid-main-side' });
    const planCard = card('平面分析：爆堆热力 / 岩块分布 / 炮孔延时 / 飞石与警戒范围', (() => {
      const c = el('canvas', { class: 'canvas-plan' }) as HTMLCanvasElement;
      requestAnimationFrame(() => drawPlanView(c, run));
      return c;
    })());
    bottom.appendChild(planCard);

    const insights = buildInsights(run);
    const insightBody = el('div', { class: 'card-body' }, [
      el('div', { class: 'tag tag-cyan', style: { marginBottom: '10px' }, text: r.networkSummary }),
      ...insights.map((t) => el('div', { class: 'insight-line', style: { fontSize: '13px', lineHeight: 1.75, color: 'var(--text-2)', padding: '7px 0', borderBottom: '1px dashed var(--border-soft)' }, text: '▸ ' + t })),
      el('div', { class: 'flex', style: { marginTop: '14px', gap: '8px', flexWrap: 'wrap' } }, [
        el('button', { class: 'btn btn-primary btn-sm', on: { click: () => ctx.navigate('network') } }, ['🔗 调整延时再对比']),
        el('button', { class: 'btn btn-cyan btn-sm', on: { click: () => ctx.navigate('sim') } }, ['💥 到 3D 仿真慢放']),
        el('button', { class: 'btn btn-sm', on: { click: () => ctx.navigate('compare') } }, ['⚖️ 多方案对比']),
      ]),
    ]);
    bottom.appendChild(card('工程师解读与建议', insightBody));
    host.appendChild(bottom);

    // 窗口缩放重绘
    resizeHandler = () => {
      const canvases = host.querySelectorAll('canvas');
      const [c1, c2, c3] = Array.from(canvases) as HTMLCanvasElement[];
      if (c1) drawGradationChart(c1, r.gradation);
      if (c2) drawProfileChart(c2, d, r);
      if (c3) drawPlanView(c3, run);
    };
    window.addEventListener('resize', resizeHandler);
  }

  void load(false);

  // picker 订阅清理
  root.querySelectorAll('select').forEach((s) => {
    const u = (s as HTMLSelectElement & { __unsub?: () => void }).__unsub;
    if (u) pickerUnsub = u;
  });

  return () => {
    pickerUnsub?.();
    if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  };
}
