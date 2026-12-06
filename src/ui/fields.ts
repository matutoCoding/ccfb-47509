// 通用表单绑定：data-bind="bench.height" 的控件 -> 直接写回当前设计并防抖持久化
import type { AppCtx } from './context';

export function sliderHtml(path: string, label: string, min: number, max: number, step: number, value: number, unit = ''): string {
  return `<div class="form-row">
    <label>${label}</label>
    <input type="range" data-bind="${path}" data-num="1" min="${min}" max="${max}" step="${step}" value="${value}">
    <span class="val" data-val="${path}" data-unit="${unit}">${value}${unit}</span>
  </div>`;
}

export function numberHtml(path: string, label: string, min: number, max: number, step: number, value: number, unit = ''): string {
  return `<div class="form-row">
    <label>${label}</label>
    <input type="number" data-bind="${path}" data-num="1" min="${min}" max="${max}" step="${step}" value="${value}">
    <span class="val" data-val="${path}" data-unit="${unit}">${value}${unit}</span>
  </div>`;
}

export function textHtml(path: string, label: string, value: string, placeholder = ''): string {
  return `<div class="form-row cols-2">
    <label>${label}</label>
    <input type="text" data-bind="${path}" value="${value.replace(/"/g, '&quot;')}" placeholder="${placeholder}">
  </div>`;
}

function setPath(obj: unknown, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
  cur[parts[parts.length - 1]] = value;
}

function escapeSel(path: string): string {
  return path.replace(/[^a-zA-Z0-9_.-]/g, '\\$&');
}

/** 绑定根节点内所有 [data-bind] 控件；onChange 在每次写回后触发（用于重绘示意图） */
export function bindFields(root: HTMLElement, ctx: AppCtx, onChange?: () => void): void {
  const controls = Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-bind]'));
  for (const el of controls) {
    const path = el.dataset.bind!;
    const handler = () => {
      let v: unknown;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') v = el.checked;
      else if (el instanceof HTMLInputElement && (el.dataset.num !== undefined || el.type === 'number' || el.type === 'range')) v = parseFloat(el.value);
      else v = el.value;
      ctx.mutate((d) => setPath(d, path, v));
      // 同步同路径其他控件与数值标签
      for (const other of controls) {
        if (other.dataset.bind !== path || other === el) continue;
        if (other instanceof HTMLInputElement && other.type !== 'checkbox') other.value = String(v);
      }
      root.querySelectorAll<HTMLElement>(`[data-val="${escapeSel(path)}"]`).forEach((s) => {
        s.textContent = `${v}${s.dataset.unit ?? ''}`;
      });
      onChange?.();
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  }

  // 数组多选 chips：data-array="bench.freeFaces" data-value="front"
  root.querySelectorAll<HTMLInputElement>('[data-array]').forEach((cb) => {
    const path = cb.dataset.array!;
    const val = cb.dataset.value!;
    const sync = () => {
      const arr: string[] = (() => {
        const parts = path.split('.'); let cur: any = ctx.current();
        for (const p of parts) cur = cur[p];
        return cur as string[];
      })();
      cb.checked = arr.includes(val);
      cb.closest('.chip-check')?.classList.toggle('on', cb.checked);
    };
    sync();
    cb.addEventListener('change', () => {
      ctx.mutate((d) => {
        const parts = path.split('.'); let cur: any = d;
        for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
        const arr = cur[parts[parts.length - 1]] as string[];
        const i = arr.indexOf(val);
        if (cb.checked && i < 0) arr.push(val);
        if (!cb.checked && i >= 0) arr.splice(i, 1);
      });
      sync();
      onChange?.();
    });
  });
}

/** 简易事件委托：root 内 [data-act="x"] 点击 -> handler(act, el, event) */
export function onAct(root: HTMLElement, handler: (act: string, el: HTMLElement, e: Event) => void): () => void {
  const fn = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (t && root.contains(t)) handler(t.dataset.act!, t, e);
  };
  root.addEventListener('click', fn);
  return () => root.removeEventListener('click', fn);
}
