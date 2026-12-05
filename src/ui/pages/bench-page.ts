import { app } from '../../state';
import { el, card, numberField, toast } from '../dom';
import { drawBenchSection } from '../bench-section';
import { createDesignFromBench } from '../design-factory';
import type { Bench, FreeFace } from '../../core/types';
import type { PageCtx } from '../../main';

export function mountBenchPage(container: HTMLElement, ctx: PageCtx): () => void {
  let selectedId = app.benches[0]?.id ?? '';
  let draft: Bench = structuredClone(app.benches.find((b) => b.id === selectedId) ?? app.benches[0]);

  const page = el('div', { class: 'page' });
  container.appendChild(page);

  const head = el('div', { class: 'page-head' }, [
    el('div', {}, [
      el('h1', { class: 'page-title', text: '🏔️ 台阶建模' }),
      el('p', { class: 'page-desc', text: '按台阶高度、坡面角与自由面建立试验台阶。系统内置 4 个典型测试台阶（中硬灰岩、坚硬花岗岩、双自由面砂岩、节理发育高陡台阶），可直接用于仿真与方案对比；也可新建/修改自定义台阶并持久化到 IndexedDB。' }),
    ]),
    el('div', { class: 'page-actions' }, [
      el('button', { class: 'btn btn-primary', on: { click: () => createBench() } }, ['＋ 新建台阶']),
      el('button', { class: 'btn btn-ghost btn-sm', on: { click: () => resetData() } }, ['↺ 重置内置数据']),
    ]),
  ]);
  page.appendChild(head);

  const layout = el('div', { class: 'grid grid-main-side' });
  page.appendChild(layout);

  const listCol = el('div', { class: 'entity-grid', id: 'bench-list' });
  const editorCol = el('div', { style: { position: 'sticky', top: '0' } });
  layout.append(listCol, editorCol);

  function renderCards(): void {
    listCol.innerHTML = '';
    for (const b of app.benches) {
      const faces = b.freeFaces.map((f) => ({ front: '正面', left: '左侧', right: '右侧' })[f]).join(' + ');
      const cardEl = el('div', {
        class: 'card entity-card' + (b.id === selectedId ? ' selected' : ''),
        on: { click: () => { selectedId = b.id; draft = structuredClone(b); renderCards(); renderEditor(); } },
      }, [
        el('div', { class: 'entity-actions' }, [
          b.builtin
            ? el('span', { class: 'tag tag-amber', text: '内置' })
            : el('button', {
                class: 'btn btn-red btn-sm btn-icon', title: '删除台阶',
                on: { click: (e) => { e.stopPropagation(); removeBench(b.id); } },
                text: '🗑',
              }),
        ]),
        el('h4', {}, [el('span', { class: 'swatch' }), el('span', { text: b.name })]),
        el('div', { class: 'entity-params' }, [
          kv('台阶高度', `${b.height} m`),
          kv('坡面角', `${b.faceAngle}°`),
          kv('平台宽度', `${b.benchWidth} m`),
          kv('侧向脊线距', `${b.sideEdgeX} m`),
          kv('自由面', faces),
          kv('坡面水平投影', `${(b.height / Math.tan((b.faceAngle * Math.PI) / 180)).toFixed(1)} m`),
        ]),
        el('div', { class: 'entity-note', text: b.note ?? '' }),
      ]);
      // 岩性色条用第一个岩性颜色近似（台阶本身不存颜色）
      const litho = app.lithologies[0];
      const sw = cardEl.querySelector('.swatch') as HTMLElement | null;
      if (sw && litho) sw.style.background = `rgb(${litho.color.map((c) => Math.round(c * 255)).join(',')})`;
      listCol.appendChild(cardEl);
    }
  }
  function kv(k: string, v: string): HTMLElement {
    return el('div', {}, [el('span', { class: 'muted', text: k + '：' }), el('b', { text: v })]);
  }

  let sectionCanvas: HTMLCanvasElement;
  function renderEditor(): void {
    editorCol.innerHTML = '';
    if (!draft) { editorCol.appendChild(emptyHint()); return; }

    sectionCanvas = el('canvas', { class: 'canvas-chart-sm', style: { height: '240px' } }) as HTMLCanvasElement;

    const nameInput = el('input', { attrs: { type: 'text' }, value: draft.name, on: { input: () => { draft.name = (nameInput as HTMLInputElement).value; } } }) as HTMLInputElement;

    const faceChecks = el('div', { class: 'grid grid-3', style: { gap: '6px' } }, [
      check('front', '正面主自由面', true, true),
      check('left', '左侧自由面', draft.freeFaces.includes('left'), false),
      check('right', '右侧自由面', draft.freeFaces.includes('right'), false),
    ]);
    function check(face: FreeFace, label: string, checked: boolean, locked: boolean): HTMLElement {
      const cb = el('input', { attrs: { type: 'checkbox' }, checked, disabled: locked }) as HTMLInputElement;
      if (!locked) cb.addEventListener('change', () => {
        const set = new Set(draft.freeFaces);
        if (cb.checked) set.add(face); else set.delete(face);
        draft.freeFaces = (['front', ...['left', 'right'].filter((f) => set.has(f as FreeFace))] as FreeFace[]);
        if (!draft.freeFaces.includes('front')) draft.freeFaces.unshift('front');
        drawBenchSection(sectionCanvas, draft);
      });
      return el('label', { class: 'check-row' }, [cb, el('span', { text: label + (locked ? '（必有）' : '') })]);
    }

    const body = el('div', { class: 'card-body' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: '台阶名称' }), nameInput]),
      el('div', { class: 'grid grid-2', style: { gap: '0 12px' } }, [
        numberField('台阶高度 H', draft.height, { min: 4, max: 40, step: 0.5, unit: 'm', onInput: (v) => { draft.height = v; refreshSection(); } }),
        numberField('坡面角 α', draft.faceAngle, { min: 35, max: 89, step: 1, unit: '°', hint: '坡面与水平面夹角，越陡投影越短', onInput: (v) => { draft.faceAngle = v; refreshSection(); } }),
        numberField('平台宽度', draft.benchWidth, { min: 8, max: 60, step: 1, unit: 'm', onInput: (v) => { draft.benchWidth = v; refreshSection(); } }),
        numberField('侧向脊线 x 距', draft.sideEdgeX, { min: 8, max: 80, step: 1, unit: 'm', hint: '含左/右侧自由面时生效', onInput: (v) => { draft.sideEdgeX = v; refreshSection(); } }),
        numberField('场景沿 x 半宽', draft.sceneHalfX, { min: 20, max: 120, step: 1, unit: 'm', onInput: (v) => { draft.sceneHalfX = v; } }),
      ]),
      el('div', { class: 'field' }, [el('span', { class: 'field-label', text: '自由面配置' }), faceChecks]),
      el('div', { class: 'field' }, [
        el('span', { class: 'field-label', text: '备注' }),
        (() => { const ta = el('textarea', { attrs: { rows: '2' }, style: { width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '8px', padding: '8px 10px', font: 'inherit', resize: 'vertical' }, text: draft.note ?? '' }) as HTMLTextAreaElement;
          ta.addEventListener('input', () => { draft.note = ta.value; });
          return ta; })(),
      ]),
      el('div', { class: 'network-svg-wrap', style: { padding: '4px' } }, [sectionCanvas]),
      el('div', { class: 'flex', style: { justifyContent: 'space-between', marginTop: '12px' } }, [
        el('button', { class: 'btn btn-primary', on: { click: () => saveDraft() } }, ['💾 保存台阶到 IndexedDB']),
        el('button', { class: 'btn btn-cyan', on: { click: () => createDesign() } }, ['➡ 以此台阶创建方案']),
      ]),
    ]);
    editorCol.appendChild(card('台阶参数（实时剖面）', body));
    requestAnimationFrame(() => drawBenchSection(sectionCanvas, draft));
  }

  function refreshSection(): void {
    if (sectionCanvas) drawBenchSection(sectionCanvas, draft);
  }

  async function saveDraft(): Promise<void> {
    await app.saveBench(structuredClone(draft));
    toast(`台阶「${draft.name}」已保存`, 'ok');
    renderCards();
  }

  async function createBench(): Promise<void> {
    const b: Bench = {
      id: 'bench-custom-' + Math.random().toString(36).slice(2, 8),
      name: `自定义台阶 ${app.benches.filter((x) => !x.builtin).length + 1}`,
      height: 12, faceAngle: 70, benchWidth: 18, freeFaces: ['front'], sideEdgeX: 30, sceneHalfX: 46,
      note: '用户自定义台阶', createdAt: Date.now(),
    };
    await app.saveBench(b);
    selectedId = b.id; draft = structuredClone(b);
    renderCards(); renderEditor();
    toast('已创建新台阶，请在右侧填写参数', 'ok');
  }

  async function removeBench(id: string): Promise<void> {
    const b = app.benchById(id);
    if (!b || b.builtin) return;
    if (!window.confirm(`删除台阶「${b.name}」？已引用它的设计方案保留快照不受影响。`)) return;
    await app.deleteBench(id);
    if (selectedId === id) { selectedId = app.benches[0]?.id ?? ''; draft = structuredClone(app.benches[0]); }
    renderCards(); renderEditor();
    toast('台阶已删除', 'ok');
  }

  async function resetData(): Promise<void> {
    if (!window.confirm('将清空你在 IndexedDB 中的全部修改并恢复 4 个内置测试台阶与示例方案，确定？')) return;
    await app.resetData();
    selectedId = app.benches[0]?.id ?? ''; draft = structuredClone(app.benches[0]);
    renderCards(); renderEditor();
    toast('已恢复内置演示数据', 'ok');
  }

  async function createDesign(): Promise<void> {
    await app.saveBench(structuredClone(draft));
    const litho = app.lithologies[0];
    if (!litho) { toast('缺少岩性数据，请先在岩性页确认', 'err'); return; }
    const d = createDesignFromBench(structuredClone(draft), structuredClone(litho));
    await app.saveDesign(d);
    app.setCurrentDesign(d.id);
    toast(`已创建方案「${d.name}」，进入炮孔布置`, 'ok');
    ctx.navigate('holes');
  }

  renderCards();
  renderEditor();
  return () => { /* 无全局监听 */ };
}

function emptyHint(): HTMLElement {
  return el('div', { class: 'card empty-state' }, [el('div', { class: 'es-ico', text: '🏔️' }), el('div', { text: '请选择或新建一个台阶' })]);
}
