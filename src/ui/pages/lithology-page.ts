import { app } from '../../state';
import { el, card, numberField, toast } from '../dom';
import type { Lithology } from '../../core/types';
import type { PageCtx } from '../../main';

export function mountLithologyPage(container: HTMLElement, _ctx: PageCtx): () => void {
  let selectedId = app.lithologies[0]?.id ?? '';
  let draft: Lithology = structuredClone(app.lithologies.find((l) => l.id === selectedId) ?? app.lithologies[0]);

  const page = el('div', { class: 'page' });
  container.appendChild(page);
  page.appendChild(el('div', { class: 'page-head' }, [
    el('div', {}, [
      el('h1', { class: 'page-title', text: '🪨 岩性参数' }),
      el('p', { class: 'page-desc', text: '录入岩石硬度（普氏系数 f）、密度与节理方向/间距/发育程度。这些参数驱动 Rosin-Rammler 块度分布：硬岩与大节理间距使块度偏粗，发育节理与良好微差延时促进破碎。岩性以快照形式嵌入设计方案，历史方案可稳定复算。' }),
    ]),
    el('div', { class: 'page-actions' }, [
      el('button', { class: 'btn btn-primary', on: { click: () => createLitho() } }, ['＋ 新建岩性']),
    ]),
  ]));

  const layout = el('div', { class: 'grid grid-main-side' });
  page.appendChild(layout);
  const listCol = el('div', { class: 'entity-grid' });
  const editorCol = el('div', { style: { position: 'sticky', top: '0' } });
  layout.append(listCol, editorCol);

  function rgbToHex(c: [number, number, number]): string {
    return '#' + c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
  }
  function hexToRgb(hex: string): [number, number, number] {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function renderCards(): void {
    listCol.innerHTML = '';
    for (const l of app.lithologies) {
      const c = el('div', {
        class: 'card entity-card' + (l.id === selectedId ? ' selected' : ''),
        on: { click: () => { selectedId = l.id; draft = structuredClone(l); renderCards(); renderEditor(); } },
      }, [
        el('div', { class: 'entity-actions' }, [
          l.builtin ? el('span', { class: 'tag tag-amber', text: '内置' })
            : el('button', { class: 'btn btn-red btn-sm btn-icon', title: '删除岩性', on: { click: (e) => { e.stopPropagation(); removeLitho(l.id); } }, text: '🗑' }),
        ]),
        el('h4', {}, [el('span', { class: 'swatch', style: { background: rgbToHex(l.color) } }), el('span', { text: l.name })]),
        el('div', { class: 'entity-params' }, [
          kv('普氏硬度 f', String(l.hardness)),
          kv('密度', `${l.density} t/m³`),
          kv('节理间距', `${l.jointSpacing} m`),
          kv('节理倾角', `${l.jointDip}°`),
          kv('走向夹角', `${l.jointStrike}°`),
          kv('发育程度', (l.jointDevelopment * 100).toFixed(0) + '%'),
        ]),
        el('div', { class: 'entity-note', text: l.note ?? '' }),
      ]);
      listCol.appendChild(c);
    }
  }
  function kv(k: string, v: string): HTMLElement {
    return el('div', {}, [el('span', { class: 'muted', text: k + '：' }), el('b', { text: v })]);
  }

  function renderEditor(): void {
    editorCol.innerHTML = '';
    if (!draft) return;
    const colorInput = el('input', { attrs: { type: 'color', value: rgbToHex(draft.color) }, style: { width: '52px', height: '38px', padding: '2px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '8px', cursor: 'pointer' }, on: { input: () => { draft.color = hexToRgb((colorInput as HTMLInputElement).value); } } }) as HTMLInputElement;
    const devRange = el('input', { attrs: { type: 'range', min: '0', max: '1', step: '0.05', value: String(draft.jointDevelopment) }, style: { width: '100%', accentColor: 'var(--accent)' }, on: { input: () => { draft.jointDevelopment = parseFloat((devRange as HTMLInputElement).value); devVal.textContent = Math.round(draft.jointDevelopment * 100) + '%'; } } }) as HTMLInputElement;
    const devVal = el('span', { class: 'mono', text: Math.round(draft.jointDevelopment * 100) + '%', style: { minWidth: '44px', textAlign: 'right' } });
    const nameInput = el('input', { attrs: { type: 'text' }, value: draft.name, on: { input: () => { draft.name = (nameInput as HTMLInputElement).value; } } }) as HTMLInputElement;

    const body = el('div', { class: 'card-body' }, [
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: '岩性名称' }), nameInput]),
      el('div', { class: 'grid grid-2', style: { gap: '0 12px' } }, [
        numberField('普氏坚固性系数 f', draft.hardness, { min: 0.5, max: 20, step: 0.1, onInput: (v) => { draft.hardness = v; } }),
        numberField('密度', draft.density, { min: 1.8, max: 3.5, step: 0.05, unit: 't/m³', onInput: (v) => { draft.density = v; } }),
        numberField('节理平均间距', draft.jointSpacing, { min: 0.2, max: 8, step: 0.1, unit: 'm', onInput: (v) => { draft.jointSpacing = v; } }),
        numberField('节理倾角', draft.jointDip, { min: 0, max: 90, step: 1, unit: '°', onInput: (v) => { draft.jointDip = v; } }),
        numberField('节理走向与台阶走向夹角', draft.jointStrike, { min: 0, max: 90, step: 1, unit: '°', onInput: (v) => { draft.jointStrike = v; } }),
        el('label', { class: 'field' }, [el('span', { class: 'field-label' }, ['节理发育程度 ', devVal]), devRange]),
      ]),
      el('label', { class: 'field' }, [el('span', { class: 'field-label', text: '岩性颜色（3D 岩块/地形着色）' }), colorInput]),
      el('label', { class: 'field' }, [
        el('span', { class: 'field-label', text: '描述' }),
        (() => { const ta = el('textarea', { attrs: { rows: '2' }, style: { width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '8px', padding: '8px 10px', font: 'inherit', resize: 'vertical' }, text: draft.note ?? '' }) as HTMLTextAreaElement;
          ta.addEventListener('input', () => { draft.note = ta.value; }); return ta; })(),
      ]),
      el('div', { class: 'flex', style: { justifyContent: 'flex-end', marginTop: '8px' } }, [
        el('button', { class: 'btn btn-primary', on: { click: () => saveDraft() } }, ['💾 保存岩性']),
      ]),
    ]);
    editorCol.appendChild(card('岩性参数编辑', body));
  }

  async function saveDraft(): Promise<void> {
    await app.saveLithology(structuredClone(draft));
    toast(`岩性「${draft.name}」已保存`, 'ok');
    renderCards();
  }
  async function createLitho(): Promise<void> {
    const l: Lithology = {
      id: 'litho-custom-' + Math.random().toString(36).slice(2, 8),
      name: '自定义岩性', hardness: 8, density: 2.7, jointSpacing: 1.5, jointDip: 60, jointStrike: 0,
      jointDevelopment: 0.5, color: [0.45, 0.42, 0.38], note: '用户录入岩性', createdAt: Date.now(),
    };
    await app.saveLithology(l);
    selectedId = l.id; draft = structuredClone(l);
    renderCards(); renderEditor();
  }
  async function removeLitho(id: string): Promise<void> {
    const l = app.lithoById(id);
    if (!l || l.builtin) return;
    if (!window.confirm(`删除岩性「${l.name}」？已有方案保留快照。`)) return;
    await app.deleteLithology(id);
    if (selectedId === id) { selectedId = app.lithologies[0]?.id ?? ''; draft = structuredClone(app.lithologies[0]); }
    renderCards(); renderEditor();
  }

  renderCards();
  renderEditor();
  return () => {};
}
