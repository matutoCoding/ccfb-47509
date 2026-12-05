// 共享 UI 组件：方案选择器、进度运行面板
import { app } from '../state';
import { el } from './dom';
import { getOrRunDesign } from '../core/runner';
import type { Design, SimRun } from '../core/types';
import type { RunProgress } from '../core/runner';

/** 全局当前方案选择器（切换后回调页面自行刷新） */
export function designPicker(onChanged?: (id: string) => void): HTMLElement {
  const sel = el('select', {
    attrs: { 'aria-label': '选择爆破设计方案' },
    on: {
      change: () => {
        const id = (sel as HTMLSelectElement).value;
        app.setCurrentDesign(id);
        onChanged?.(id);
      },
    },
  }, app.designs.map((d) => el('option', {
    attrs: { value: d.id, selected: d.id === app.currentDesignId ? true : undefined },
    text: `${d.name}（${d.bench.name.replace(/^测试台阶[①②③④]\s*/, '')}）`,
  })));
  (sel as HTMLSelectElement).value = app.currentDesignId;

  const meta = el('span', { class: 'dp-meta' });
  const updateMeta = () => {
    const d = app.currentDesign();
    if (!d) return;
    meta.textContent = `${d.bench.height}m 台阶 · ${d.drill.rows}排×${d.drill.columns}孔 · 单孔${d.drill.chargePerHole}kg · ${d.lithology.name.split('（')[0]}`;
  };
  updateMeta();
  const unsub = app.subscribe(updateMeta);
  // 元素被移除时取消订阅（简单处理：监听 document 不行，交给页面 cleanup 调用 destroy）
  (sel as HTMLSelectElement & { __unsub?: () => void }).__unsub = unsub;

  return el('div', { class: 'design-picker' }, [sel, meta]);
}

/** 在容器内显示进度并运行（或取缓存）一个方案，返回 SimRun */
export async function runWithProgress(
  host: HTMLElement,
  design: Design,
  opts: { force?: boolean; title?: string } = {},
): Promise<SimRun> {
  host.innerHTML = '';
  const barFill = el('div', { class: 'progress-fill' });
  const label = el('div', { class: 'progress-label', text: '准备仿真…' });
  const pct = el('div', { class: 'progress-label', text: '0%' });
  host.appendChild(el('div', { class: 'progress-wrap' }, [
    el('div', { class: 'flex', style: { justifyContent: 'center' } }, [el('span', { class: 'spinner' }), el('strong', { text: opts.title ?? '正在运行 5 万岩块破碎抛掷仿真' })]),
    el('div', { class: 'progress-bar' }, [barFill]),
    el('div', { class: 'flex', style: { justifyContent: 'space-between', maxWidth: '420px', margin: '0 auto' } }, [label, pct]),
  ]));

  const onProgress = (p: RunProgress) => {
    const ratio = p.phase === 'build' ? p.ratio : p.ratio;
    barFill.style.width = `${Math.round(ratio * 100)}%`;
    pct.textContent = `${Math.round(ratio * 100)}%`;
    if (p.phase === 'sim') {
      label.textContent = `物理步进中 · t=${p.simTime.toFixed(2)}s · 已堆积 ${p.settled.toLocaleString()}/${p.total}`;
    } else if (p.phase === 'analyze') {
      label.textContent = '爆堆形状与块度统计分析…';
    } else {
      label.textContent = '生成 50000 个岩块与破碎场…';
    }
  };

  const run = await getOrRunDesign(design, onProgress, opts.force);
  return run;
}

export function metricCard(label: string, value: string, unit = '', sub = '', tone: '' | 'accent' | 'cyan' | 'green' | 'red' = ''): HTMLElement {
  return el('div', { class: `metric ${tone}` }, [
    el('div', { class: 'metric-label', text: label }),
    el('div', { class: 'metric-value' }, [value, unit ? el('span', { class: 'unit', text: unit }) : null]),
    sub ? el('div', { class: 'metric-sub', text: sub }) : null,
  ]);
}

export function emptyState(icon: string, text: string): HTMLElement {
  return el('div', { class: 'empty-state' }, [el('div', { class: 'es-ico', text: icon }), el('div', { text })]);
}
