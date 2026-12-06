import './styles.css';
import type { Design, PageId } from './core/types';
import { ensureSeeded, saveDesign, deleteDesign, getAllDesigns, resetSeeds } from './core/db';
import { newDesignFrom, seedDesigns } from './core/design';
import type { AppCtx, AppState } from './ui/context';
import { mountBenchPage } from './ui/pages/bench-page';
import { mountLithologyPage } from './ui/pages/lithology-page';
import { mountHolesPage } from './ui/pages/holes-page';
import { mountNetworkPage } from './ui/pages/network-page';
import { mountSimPage } from './ui/pages/sim-page';
import { mountAnalysisPage } from './ui/pages/analysis-page';
import { mountComparePage } from './ui/pages/compare-page';

const PAGES: Record<PageId, { icon: string; label: string; mount: (root: HTMLElement, ctx: AppCtx) => () => void }> = {
  bench: { icon: '⛰️', label: '台阶', mount: mountBenchPage },
  lithology: { icon: '🪨', label: '岩性', mount: mountLithologyPage },
  holes: { icon: '🎯', label: '炮孔', mount: mountHolesPage },
  network: { icon: '🔗', label: '起爆网路', mount: mountNetworkPage },
  sim: { icon: '🎥', label: '爆破仿真', mount: mountSimPage },
  analysis: { icon: '📊', label: '爆堆分析', mount: mountAnalysisPage },
  compare: { icon: '⚖️', label: '方案对比', mount: mountComparePage },
};
const PAGE_ORDER: PageId[] = ['bench', 'lithology', 'holes', 'network', 'sim', 'analysis', 'compare'];

function parseHash(): PageId {
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (PAGE_ORDER as string[]).includes(h) ? (h as PageId) : 'sim';
}

function start(): void {
  const appEl = document.getElementById('app');
  if (!appEl) return;
  const app: HTMLElement = appEl;
  app.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <div class="logo">⛏</div>
        <div>露天铁矿台阶爆破仿真平台
          <small>BENCH BLAST SIMULATOR · TYPESCRIPT + WEBGPU</small>
        </div>
      </div>
      <select class="design-select" id="designSelect" title="切换爆破设计方案"></select>
      <button class="btn sm" id="btnDuplicate" title="复制当前方案">📋 复制</button>
      <button class="btn sm" id="btnNew" title="基于当前方案新建">＋ 新建</button>
      <button class="btn sm danger" id="btnDelete" title="删除当前方案">🗑 删除</button>
      <div class="spacer"></div>
      <span class="save-state" id="saveState">已加载</span>
      <button class="btn primary" id="btnGoSim">▶ 爆破仿真</button>
    </header>
    <div class="shell">
      <nav class="sidebar" id="sidebar">
        ${PAGE_ORDER.map((p, i) => `
          <div class="nav-item" data-page="${p}">
            <span class="ni-ico">${PAGES[p].icon}</span><span>${i + 1}. ${PAGES[p].label}</span>
          </div>`).join('')}
        <div class="nav-sep"></div>
        <div class="side-foot">
          四个内置测试台阶 TB-01 ~ TB-04<br>
          设计数据存于 IndexedDB<br>
          50,000 岩块 · 自研破碎/抛掷
        </div>
      </nav>
      <main class="page" id="pageRoot"></main>
    </div>
    <div class="toast-wrap" id="toastWrap"></div>`;

  const pageRoot = app.querySelector<HTMLElement>('#pageRoot')!;
  const designSelect = app.querySelector<HTMLSelectElement>('#designSelect')!;
  const saveState = app.querySelector<HTMLElement>('#saveState')!;
  const toastWrap = app.querySelector<HTMLElement>('#toastWrap')!;

  const state: AppState = { designs: [], currentId: '', page: parseHash(), dirty: false, saveLabel: '' };
  let cleanupPage: (() => void) | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const toast = (msg: string, kind: 'ok' | 'err' = 'ok') => {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    toastWrap.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 2800);
  };

  const current = (): Design => {
    const d = state.designs.find((x) => x.id === state.currentId);
    if (!d) throw new Error('当前方案不存在');
    return d;
  };

  const setSaveLabel = (text: string, dirty = false) => {
    saveState.textContent = text;
    saveState.classList.toggle('dirty', dirty);
  };

  const saveCurrent = async (): Promise<void> => {
    const d = current();
    setSaveLabel('保存中…', true);
    try {
      await saveDesign(d);
      state.dirty = false;
      const t = new Date();
      setSaveLabel(`✓ 已保存 ${t.getHours().toString().padStart(2, '0')}:${t.getMinutes().toString().padStart(2, '0')}:${t.getSeconds().toString().padStart(2, '0')}`);
    } catch (e) {
      console.error(e);
      setSaveLabel('保存失败', true);
      toast('IndexedDB 保存失败：' + (e as Error).message, 'err');
    }
  };

  const scheduleSave = () => {
    state.dirty = true;
    setSaveLabel('编辑中…（自动保存）', true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void saveCurrent(); }, 700);
  };

  const ctx: AppCtx = {
    state,
    go: (p: PageId) => {
      if (state.page === p) renderPage();
      else window.location.hash = `#/${p}`;
    },
    current,
    mutate: (fn) => { fn(current()); scheduleSave(); },
    saveCurrent,
    persistDesign: async (d: Design) => { await saveDesign(d); },
    saveResult: async (result) => { current().result = result; await saveCurrent(); },
    selectDesign: (id: string) => {
      state.currentId = id;
      localStorage.setItem('bb-current-id', id);
      renderDesignSelect();
      renderPage();
    },
    createDesign: () => {
      const n = state.designs.length + 1;
      const d = newDesignFrom(current(), `新方案 ${n}（基于 ${current().name.slice(0, 18)}）`);
      state.designs.push(d);
      void saveDesign(d).then(() => {
        state.currentId = d.id;
        localStorage.setItem('bb-current-id', d.id);
        renderDesignSelect();
        renderPage();
        toast('已创建新方案，可在各页面编辑');
      });
    },
    duplicateCurrent: () => {
      const d = newDesignFrom(current(), current().name + ' 副本');
      state.designs.push(d);
      void saveDesign(d).then(() => {
        state.currentId = d.id;
        localStorage.setItem('bb-current-id', d.id);
        renderDesignSelect();
        renderPage();
        toast('已复制当前方案');
      });
    },
    removeCurrent: async () => {
      const d = current();
      if (!window.confirm(`确定删除方案「${d.name}」？此操作不可撤销。`)) return;
      await deleteDesign(d.id);
      state.designs = state.designs.filter((x) => x.id !== d.id);
      const next = state.designs.find((x) => x.id === 'tb-01') ?? state.designs[0];
      if (next) {
        state.currentId = next.id;
        localStorage.setItem('bb-current-id', next.id);
      }
      renderDesignSelect();
      renderPage();
      toast('方案已删除');
    },
    resetBuiltins: async () => {
      state.designs = await resetSeeds();
      if (!state.designs.find((x) => x.id === state.currentId)) state.currentId = 'tb-01';
      renderDesignSelect();
      renderPage();
      toast('四个测试台阶已恢复');
    },
    toast,
  };

  function renderDesignSelect() {
    const builtins = state.designs.filter((d) => d.builtin);
    const users = state.designs.filter((d) => !d.builtin);
    const opt = (d: Design) => `<option value="${d.id}" ${d.id === state.currentId ? 'selected' : ''}>${d.builtin ? '🏗 ' : '📋 '}${d.name}</option>`;
    designSelect.innerHTML = `
      ${builtins.length ? `<optgroup label="内置测试台阶">${builtins.map(opt).join('')}</optgroup>` : ''}
      ${users.length ? `<optgroup label="我的方案">${users.map(opt).join('')}</optgroup>` : ''}`;
  }

  function updateNav() {
    app.querySelectorAll<HTMLElement>('.nav-item').forEach((n) => {
      n.classList.toggle('active', n.dataset.page === state.page);
    });
  }

  function renderPage() {
    if (cleanupPage) { try { cleanupPage(); } catch (e) { console.error(e); } cleanupPage = null; }
    pageRoot.classList.toggle('page-sim', state.page === 'sim');
    pageRoot.innerHTML = '';
    const mod = PAGES[state.page];
    try {
      cleanupPage = mod.mount(pageRoot, ctx);
    } catch (e) {
      console.error('页面挂载失败', e);
      pageRoot.innerHTML = `<div class="card empty-state"><div class="big">⚠️</div><div>页面渲染出错：${(e as Error).message}</div></div>`;
    }
    pageRoot.scrollTop = 0;
    updateNav();
  }

  // 导航事件
  app.querySelector<HTMLElement>('#sidebar')!.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.nav-item');
    if (item) ctx.go(item.dataset.page as PageId);
  });
  designSelect.addEventListener('change', () => ctx.selectDesign(designSelect.value));
  app.querySelector('#btnNew')!.addEventListener('click', () => ctx.createDesign());
  app.querySelector('#btnDuplicate')!.addEventListener('click', () => ctx.duplicateCurrent());
  app.querySelector('#btnDelete')!.addEventListener('click', () => { void ctx.removeCurrent(); });
  app.querySelector('#btnGoSim')!.addEventListener('click', () => ctx.go('sim'));
  window.addEventListener('hashchange', () => {
    state.page = parseHash();
    renderPage();
  });

  // 启动：载入 IndexedDB（首次写入四个测试台阶）
  (async () => {
    try {
      state.designs = await ensureSeeded();
    } catch (e) {
      console.error('IndexedDB 初始化失败，使用内置数据', e);
      state.designs = seedDesigns();
      toast('IndexedDB 不可用，方案不会持久化', 'err');
    }
    const stored = localStorage.getItem('bb-current-id');
    state.currentId = (stored && state.designs.find((d) => d.id === stored))
      ? stored
      : (state.designs.find((d) => d.id === 'tb-01')?.id ?? state.designs[0].id);
    renderDesignSelect();
    renderPage();
    setSaveLabel('就绪 · 数据存于 IndexedDB');
  })();
}

start();
