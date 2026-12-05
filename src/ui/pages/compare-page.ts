import { app } from '../../state';
import { el, card } from '../dom';
import { runWithProgress } from '../components';
import { drawCompareCurves, drawCompareProfiles, COMPARE_COLORS } from '../charts';
import { getOrRunDesign } from '../../core/runner';
import type { Design, SimRun } from '../../core/types';
import type { PageCtx } from '../../main';

const DEFAULT_PICK = ['design-a-instant', 'design-a-seq', 'design-a-row'];

export function mountComparePage(container: HTMLElement, _ctx: PageCtx): () => void {
  const root = el('div', { class: 'page' });
  container.appendChild(root);

  root.appendChild(el('div', { class: 'page-head' }, [
    el('div', {}, [
      el('h1', { class: 'page-title', text: '⚖️ 设计方案对比' }),
      el('p', { class: 'page-desc', text: '勾选 2–6 个设计方案（可跨台阶/岩性/网路），各自运行 5 万岩块仿真后，对比飞石警戒、爆堆形状、块度分布等关键指标与叠加曲线。默认勾选同一灰岩台阶的三种延时策略，可直接验证延时对爆堆形状的影响。' }),
    ]),
    el('div', { class: 'page-actions' }, [
      el('button', { class: 'btn btn-primary', id: 'compare-run', text: '▶ 运行选中方案对比' }),
    ]),
  ]));

  // 选择区
  const checksHost = el('div', { class: 'compare-checks' });
  const selected = new Set<string>(app.designs.filter((d) => DEFAULT_PICK.includes(d.id)).map((d) => d.id));
  if (selected.size === 0) app.designs.slice(0, 3).forEach((d) => selected.add(d.id));

  for (const d of app.designs) {
    const cb = el('input', { attrs: { type: 'checkbox' }, checked: selected.has(d.id) }) as HTMLInputElement;
    cb.addEventListener('change', () => {
      if (cb.checked) selected.add(d.id); else selected.delete(d.id);
      item.classList.toggle('checked', cb.checked);
    });
    const item = el('label', { class: 'compare-item' + (selected.has(d.id) ? ' checked' : '') }, [
      cb,
      el('div', { style: { minWidth: 0 } }, [
        el('div', { class: 'ci-name', text: d.name }),
        el('div', { class: 'ci-sub', text: `${d.bench.name.replace(/^测试台阶[①②③④]\s*/, '')} · ${d.lithology.name.split('（')[0]} · ${d.network.preset}` }),
      ]),
    ]);
    checksHost.appendChild(item);
  }
  root.appendChild(card('选择对比方案（建议同台阶、不同延时）', checksHost));

  const progressHost = el('div', { class: 'mt-16' });
  root.appendChild(progressHost);
  const resultHost = el('div', { class: 'mt-16' });
  root.appendChild(resultHost);

  const runBtn = root.querySelector('#compare-run') as HTMLButtonElement;
  runBtn.addEventListener('click', () => { void runCompare(); });

  async function runCompare(): Promise<void> {
    const ids = Array.from(selected);
    if (ids.length < 1) return;
    const designs = ids.map((id) => app.designs.find((d) => d.id === id)!).filter(Boolean);
    runBtn.disabled = true;
    resultHost.innerHTML = '';
    progressHost.innerHTML = '';
    const prog = el('div');
    progressHost.appendChild(prog);

    const runs: SimRun[] = [];
    for (let i = 0; i < designs.length; i++) {
      const d = designs[i];
      const sub = el('div', { class: 'progress-wrap', style: { padding: '14px' } }, [
        el('div', { class: 'progress-label', text: `[${i + 1}/${designs.length}] ${d.name}` }),
        el('div', { class: 'progress-bar' }, [el('div', { class: 'progress-fill', style: { width: '0%' } })]),
      ]);
      prog.appendChild(sub);
      const bar = sub.querySelector('.progress-fill') as HTMLElement;
      const label = sub.querySelector('.progress-label') as HTMLElement;
      try {
        const run = await getOrRunDesign(d, (p) => {
          bar.style.width = Math.round(p.ratio * 100) + '%';
          label.textContent = `[${i + 1}/${designs.length}] ${d.name} · ${p.phase} ${Math.round(p.ratio * 100)}%`;
        });
        runs.push(run);
      } catch (e) {
        label.textContent = `方案「${d.name}」运行失败：${e instanceof Error ? e.message : String(e)}`;
      }
    }
    progressHost.innerHTML = '';
    runBtn.disabled = false;
    if (runs.length) renderCompare(runs);
  }

  function renderCompare(runs: SimRun[]): void {
    resultHost.innerHTML = '';
    const colored = runs.map((run, i) => ({ run, color: COMPARE_COLORS[i % COMPARE_COLORS.length] }));

    // 对比表
    const cols: { key: string; label: string; fmt: (r: SimRun) => string; better?: 'min' | 'max' }[] = [
      { key: 'fly', label: '飞石最远(m)', fmt: (r) => r.result.flyrockMax.toFixed(1), better: 'min' },
      { key: 'warn', label: '警戒半径(m)', fmt: (r) => String(r.result.warningRadius), better: 'min' },
      { key: 'L', label: '堆长 x(m)', fmt: (r) => r.result.pileLengthX.toFixed(1) },
      { key: 'W', label: '堆宽 z(m)', fmt: (r) => r.result.pileWidthZ.toFixed(1) },
      { key: 'H', label: '最大堆高(m)', fmt: (r) => r.result.pileMaxHeight.toFixed(1) },
      { key: 'cz', label: '质心 z(m)', fmt: (r) => r.result.centroidZ.toFixed(1) },
      { key: 'cx', label: '质心 x(m)', fmt: (r) => r.result.centroidX.toFixed(1) },
      { key: 'aspect', label: '长宽比', fmt: (r) => r.result.aspectRatio.toFixed(2) },
      { key: 'p50', label: 'P50(mm)', fmt: (r) => String(Math.round(r.result.gradation.p50 * 1000)), better: 'min' },
      { key: 'over', label: '大块率(%)', fmt: (r) => (r.result.gradation.oversizeRate * 100).toFixed(1), better: 'min' },
      { key: 'swell', label: '松散系数', fmt: (r) => r.result.swellFactor.toFixed(2) },
      { key: 'ms', label: '计算耗时(ms)', fmt: (r) => String(Math.round(r.result.computeMs)) },
    ];
    const header = el('tr', {}, ['方案', ...cols.map((c) => el('th', { class: 'num', text: c.label }))]);
    const tbody = el('tbody', {}, colored.map(({ run, color }) => {
      const cells = cols.map((c) => {
        let cls = 'num';
        let style = '';
        if (c.better) {
          const vals = colored.map((x) => parseFloat(c.fmt(x.run)));
          const best = c.better === 'min' ? Math.min(...vals) : Math.max(...vals);
          if (parseFloat(c.fmt(run)) === best) style = 'color:var(--green);font-weight:700';
        }
        return el('td', { class: cls, style, text: c.fmt(run) });
      });
      return el('tr', {}, [
        el('td', {}, [el('span', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: color, marginRight: '8px' } }), el('strong', { text: run.design.name })]),
        ...cells,
      ]);
    }));
    const table = el('table', { class: 'data' }, [el('thead', {}, [header]), tbody]);
    resultHost.appendChild(card('指标对比表（绿色=该列最优）', el('div', { class: 'table-wrap' }, [table])));

    // 图表
    const charts = el('div', { class: 'grid grid-2', style: { marginTop: '14px' } }, [
      card('块度累计通过曲线对比', (() => {
        const c = el('canvas', { class: 'canvas-chart' }) as HTMLCanvasElement;
        requestAnimationFrame(() => drawCompareCurves(c, colored.map(({ run, color }) => ({ name: run.design.name, color, g: run.result.gradation }))));
        return c;
      })()),
      card('爆堆纵剖面叠加（z 向形状差异）', (() => {
        const c = el('canvas', { class: 'canvas-chart' }) as HTMLCanvasElement;
        requestAnimationFrame(() => drawCompareProfiles(c, colored.map(({ run, color }) => ({ name: run.design.name, color, r: run.result }))));
        return c;
      })()),
    ]);
    resultHost.appendChild(charts);

    // 延时敏感性结论（同台阶分组）
    const byBench = new Map<string, SimRun[]>();
    for (const { run } of colored) {
      const k = run.design.benchId;
      if (!byBench.has(k)) byBench.set(k, []);
      byBench.get(k)!.push(run);
    }
    const notes: string[] = [];
    for (const [bid, group] of byBench) {
      if (group.length < 2) continue;
      const fly = group.map((g) => g.result.flyrockMax);
      const p50 = group.map((g) => g.result.gradation.p50 * 1000);
      const cz = group.map((g) => g.result.centroidZ);
      const b = app.benchById(bid);
      notes.push(`【${b?.name.replace(/^测试台阶[①②③④]\s*/, '') ?? bid}】${group.length} 个方案：飞石最远 ${Math.min(...fly).toFixed(1)}–${Math.max(...fly).toFixed(1)}m（极差 ${(Math.max(...fly) - Math.min(...fly)).toFixed(1)}m）；质量 P50 ${Math.round(Math.min(...p50))}–${Math.round(Math.max(...p50))}mm；爆堆质心 z ${Math.min(...cz).toFixed(1)}–${Math.max(...cz).toFixed(1)}m。`);
    }
    if (notes.length) {
      resultHost.appendChild(card('延时敏感性结论', el('div', { class: 'card-body' }, notes.map((n) => el('div', { style: { fontSize: '13.5px', lineHeight: 1.8, color: 'var(--text-2)' }, text: '▸ ' + n })))));
    }
  }

  // 首次进入自动运行默认选中的 A 组对比
  void runCompare();

  return () => {};
}
