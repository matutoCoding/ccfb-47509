// 极简 DOM 构建辅助

export type Child = Node | string | null | undefined | false;

export interface ElProps {
  class?: string;
  id?: string;
  text?: string;
  html?: string;
  style?: string | Record<string, string | number>;
  attrs?: Record<string, string | number | boolean | undefined>;
  on?: Record<string, EventListenerOrEventListenerObject>;
  value?: string | number;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  dataset?: Record<string, string>;
  role?: string;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.id) node.id = props.id;
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.html !== undefined) node.innerHTML = props.html;
  if (props.title) node.title = props.title;
  if (props.role) node.setAttribute('role', props.role);
  if (props.style) {
    if (typeof props.style === 'string') node.setAttribute('style', props.style);
    else {
      for (const [k, v] of Object.entries(props.style)) {
        if (v === undefined || v === null) continue;
        (node.style as unknown as Record<string, string>)[k] = typeof v === 'number' ? String(v) : v;
      }
    }
  }
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) {
      if (v === undefined || v === false) continue;
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  if (props.dataset) for (const [k, v] of Object.entries(props.dataset)) node.dataset[k] = v;
  if (props.on) for (const [ev, fn] of Object.entries(props.on)) node.addEventListener(ev, fn);
  if (props.value !== undefined && 'value' in node) (node as HTMLInputElement).value = String(props.value);
  if (props.checked !== undefined && 'checked' in node) (node as HTMLInputElement).checked = props.checked;
  if (props.disabled !== undefined && 'disabled' in node) (node as HTMLInputElement & { disabled: boolean }).disabled = props.disabled;
  for (const ch of children) {
    if (ch === null || ch === undefined || ch === false) continue;
    node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
  }
  return node;
}

export function clearNode(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, children: SVGElement[] = []): SVGElementTagNameMap[K] {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  for (const c of children) n.appendChild(c);
  return n;
}

let toastTimer: number | undefined;
export function toast(message: string, kind: 'info' | 'ok' | 'err' = 'info'): void {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = el('div', { id: 'toast-host' });
    document.body.appendChild(host);
  }
  const t = el('div', { class: `toast toast-${kind}`, text: message });
  host.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, 2600);
}

/** 数字输入框（带单位与范围），值变化回调 */
export function numberField(
  label: string,
  value: number,
  opts: { min?: number; max?: number; step?: number; unit?: string; onInput: (v: number) => void; hint?: string },
): HTMLElement {
  const input = el('input', {
    attrs: { type: 'number', min: opts.min, max: opts.max, step: opts.step ?? 'any' },
    value: String(value),
    on: {
      input: () => {
        const v = parseFloat((input as HTMLInputElement).value);
        if (Number.isFinite(v)) opts.onInput(v);
      },
    },
  }) as HTMLInputElement;
  return el('label', { class: 'field' }, [
    el('span', { class: 'field-label' }, [label, opts.unit ? el('em', { class: 'field-unit', text: opts.unit }) : null]),
    input,
    opts.hint ? el('span', { class: 'field-hint', text: opts.hint }) : null,
  ]);
}

export function selectField<T extends string>(
  label: string,
  options: { value: T; label: string }[],
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const sel = el('select', {
    on: { change: () => onChange((sel as HTMLSelectElement).value as T) },
  }, options.map((o) => el('option', { attrs: { value: o.value, selected: o.value === value ? true : undefined } }, [o.label])));
  (sel as HTMLSelectElement).value = value;
  return el('label', { class: 'field' }, [el('span', { class: 'field-label', text: label }), sel]);
}

export function card(title: string | HTMLElement, body: HTMLElement | HTMLElement[], extra?: HTMLElement): HTMLElement {
  const head = el('div', { class: 'card-head' }, [
    typeof title === 'string' ? el('h3', { class: 'card-title', text: title }) : title,
    extra ?? null,
  ]);
  const b = el('div', { class: 'card-body' }, Array.isArray(body) ? body : [body]);
  return el('section', { class: 'card' }, [head, b]);
}
