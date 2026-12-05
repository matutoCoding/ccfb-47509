import './styles.css';
import { app } from './state';
import { el } from './ui/dom';
import { mountBenchPage } from './ui/pages/bench-page';
import { mountLithologyPage } from './ui/pages/lithology-page';
import { mountHolesPage } from './ui/pages/holes-page';
import { mountNetworkPage } from './ui/pages/network-page';
import { mountSimPage } from './ui/pages/sim-page';
import { mountAnalysisPage } from './ui/pages/analysis-page';
import { mountComparePage } from './ui/pages/compare-page';
import { getOrRunDesign } from './core/runner';

export interface PageCtx {
  navigate: (route: string) => void;
}

type MountFn = (container: HTMLElement, ctx: PageCtx) => (() => void) | void;

const ROUTES: Record<string, { label: string; icon: string; mount: MountFn }> = {
  bench: { label: '台阶', icon: '🏔️', mount: mountBenchPage },
  lithology: { label: '岩性', icon: '🪨', mount: mountLithologyPage },
  holes: { label: '炮孔', icon: '🎯', mount: mountHolesPage },
  network: { label: '起爆网路', icon: '🔗', mount: mountNetworkPage },
  sim: { label: '爆破仿真', icon: '💥', mount: mountSimPage },
  analysis: { label: '爆堆分析', icon: '📊', mount: mountAnalysisPage },
  compare: { label: '方案对比', icon: '⚖️', mount: mountComparePage },
};

function currentRoute(): string {
  const h = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES[h] ? h : 'sim';
}

function buildShell(): { view: HTMLElement; badge: HTMLElement } {
  const nav = el('nav', { class: 'nav' }, Object.entries(ROUTES).map(([key, r]) =>
    el('a', {
      class: 'nav-item',
      attrs: { href: `#/${key}`, 'data-route': key },
      on: { click: (e) => { e.preventDefault(); location.hash = `#/${key}`; } },
    }, [el('span', { class: 'nav-ico', text: r.icon }), el('span', { text: r.label })]),
  ));

  const hasWebGPU = typeof navigator !== 'undefined' && !!navigator.gpu;
  const badge = el('span', { class: 'backend-badge' + (hasWebGPU ? '' : ' off'), id: 'backend-badge' }, [
    el('span', { class: 'backend-dot' }),
    el('span', { id: 'backend-text', text: hasWebGPU ? 'WebGPU 就绪' : 'WebGPU 不可用' }),
  ]);

  const topbar = el('header', { class: 'topbar' }, [
    el('div', { class: 'brand' }, [
      el('div', { class: 'brand-logo', html: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 20L9 9l4 6 2-3 6 8H3z" fill="#1c1305"/><circle cx="17" cy="6" r="2.2" fill="#1c1305"/></svg>' }),
      el('div', {}, [
        el('div', { class: 'brand-title', text: '台阶爆破仿真系统' }),
        el('div', { class: 'brand-sub brand-min', text: 'BENCH BLAST · TYPESCRIPT + WEBGPU' }),
      ]),
    ]),
    nav,
    el('div', { class: 'topbar-right' }, [badge]),
  ]);

  const view = el('main', { id: 'view' });
  document.getElementById('app')!.append(topbar, view);
  return { view, badge };
}

let cleanup: (() => void) | null = null;
let viewEl: HTMLElement | null = null;

function renderRoute(): void {
  if (!viewEl) return;
  const routeKey = currentRoute();
  document.querySelectorAll<HTMLElement>('.nav-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.route === routeKey);
  });
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  viewEl.innerHTML = '';
  const route = ROUTES[routeKey];
  try {
    const c = route.mount(viewEl, { navigate: (r) => { location.hash = `#/${r}`; } });
    cleanup = c ?? null;
  } catch (e) {
    console.error('页面挂载失败', e);
    viewEl.appendChild(el('div', { class: 'empty-state' }, [el('div', { class: 'es-ico', text: '⚠️' }), el('div', { text: '页面加载失败：' + (e instanceof Error ? e.message : String(e)) })]));
  }
}

// 调试/自动化验证钩子
(function exposeDebugApi() {
  (window as unknown as Record<string, unknown>).__blast = {
    app,
    go: (r: string) => { location.hash = `#/${r}`; },
    routes: Object.keys(ROUTES),
    async runHeadless(id?: string) {
      const d = id ? app.designs.find((x) => x.id === id) : app.currentDesign();
      if (!d) throw new Error('no design');
      const run = await getOrRunDesign(d, undefined, true);
      const r = run.result;
      return {
        id: d.id, name: d.name,
        flyrockMax: r.flyrockMax, warningRadius: r.warningRadius,
        pileLengthX: r.pileLengthX, pileWidthZ: r.pileWidthZ, pileMaxHeight: r.pileMaxHeight,
        pileVolume: r.pileVolume, swellFactor: r.swellFactor,
        centroidX: r.centroidX, centroidZ: r.centroidZ, centroidToeOffset: r.centroidToeOffset,
        frontSlope: r.frontSlopeAngle, backSlope: r.backSlopeAngle,
        p50mm: Math.round(r.gradation.p50 * 1000), p80mm: Math.round(r.gradation.p80 * 1000),
        oversizePct: +(r.gradation.oversizeRate * 100).toFixed(1),
        rrN: r.gradation.rrN, rrXc: r.gradation.rrXc,
        computeMs: Math.round(r.computeMs), relaxPasses: r.relaxPasses,
        simDuration: r.simDuration,
      };
    },
    setBackendBadge(ok: boolean, text: string) {
      const badge = document.getElementById('backend-badge');
      const t = document.getElementById('backend-text');
      if (badge) badge.classList.toggle('off', !ok);
      if (t) t.textContent = text;
    },
  };
})();

async function boot(): Promise<void> {
  const shell = buildShell();
  viewEl = shell.view;
  window.addEventListener('hashchange', renderRoute);
  await app.init();
  if (!location.hash) location.hash = '#/sim';
  renderRoute();
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('app')?.appendChild(el('div', { class: 'empty-state', text: '初始化失败：' + (e instanceof Error ? e.message : String(e)) }));
});
