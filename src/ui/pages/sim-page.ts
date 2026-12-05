import { app, runStore } from '../../state';
import { el, card, toast } from '../dom';
import { designPicker } from '../components';
import { WebGPURenderer } from '../../render/renderer';
import { SimView, type ViewStats } from '../../render/sim-view';
import { analyzeSimulation } from '../../core/analysis';
import type { SimRun } from '../../core/types';
import type { PageCtx } from '../../main';

export function mountSimPage(container: HTMLElement, ctx: PageCtx): () => void {
  const page = el('div', { class: 'page', style: { maxWidth: 'none' } });
  container.appendChild(page);

  const layout = el('div', { class: 'sim-layout' });
  page.appendChild(layout);

  // ---------- 视口 ----------
  const viewport = el('div', { class: 'sim-viewport' });
  const canvas = el('canvas', { class: 'webgpu-canvas', attrs: { 'aria-label': '台阶爆破三维仿真视图' } }) as HTMLCanvasElement;
  viewport.appendChild(canvas);

  const loading = el('div', { class: 'hud', style: { inset: '0', display: 'grid', placeItems: 'center', pointerEvents: 'auto' } }, [
    el('div', { class: 'card', style: { padding: '22px 28px', textAlign: 'center' } }, [
      el('div', { class: 'spinner', style: { width: '26px', height: '26px', borderWidth: '3px', margin: '0 auto 12px' } }),
      el('div', { text: '正在初始化 WebGPU 渲染器与 5 万岩块…' }),
    ]),
  ]);
  viewport.appendChild(loading);

  // HUD 左上
  const fpsVal = el('b', { text: '--' });
  const frameVal = el('b', { text: '--' });
  const hudTl = el('div', { class: 'hud hud-tl' }, [
    chip('FPS', fpsVal, 'fps-good'),
    chip('帧时', frameVal, ''),
    chip('岩块', el('b', { text: '50,000' })),
  ]);
  viewport.appendChild(hudTl);

  // HUD 右上
  const statusBadge = el('span', { class: 'hud-badge badge-running', text: '● 仿真运行中' });
  const timeVal = el('b', { text: '0.00s' });
  const hudTr = el('div', { class: 'hud hud-tr' }, [statusBadge, chip('仿真时钟', timeVal)]);
  viewport.appendChild(hudTr);

  // HUD 左下：进度 + 统计
  const progressFill = el('div', { class: 'timeline-fill' });
  const marks = el('div', { class: 'timeline-marks' });
  const timeline = el('div', { class: 'timeline', style: { width: 'min(420px, 46vw)' } }, [progressFill, marks]);
  const statFired = el('b', { text: '0/0' });
  const statFly = el('b', { text: '0' });
  const statSettle = el('b', { text: '0' });
  const statFlyrock = el('b', { text: '0.0m' });
  const hudBl = el('div', { class: 'hud hud-bl' }, [
    el('div', { class: 'hud-chip', style: { flexDirection: 'column', alignItems: 'stretch', gap: '6px', width: 'min(420px, 46vw)' } }, [
      el('div', { class: 'flex', style: { justifyContent: 'space-between', fontSize: '11.5px' } }, [
        el('span', { text: '起爆进度' }), el('span', { class: 'mono', text: '蓝刻线=各孔起爆时刻' }),
      ]),
      timeline,
      el('div', { class: 'flex', style: { gap: '14px', flexWrap: 'wrap', fontSize: '11.5px' } }, [
        el('span', {}, ['已起爆 ', statFired]),
        el('span', {}, ['飞行 ', statFly]),
        el('span', {}, ['堆积 ', statSettle]),
        el('span', {}, ['实时飞石 ', statFlyrock]),
      ]),
    ]),
  ]);
  viewport.appendChild(hudBl);

  // 完成横幅
  const doneBanner = el('div', { class: 'hud hud-br', style: { pointerEvents: 'auto', display: 'none' } }, [
    el('button', { class: 'btn btn-cyan', on: { click: () => ctx.navigate('analysis') } }, ['📊 爆堆分析已生成 →']),
  ]);
  viewport.appendChild(doneBanner);

  layout.appendChild(viewport);

  // ---------- 右侧控制面板 ----------
  const panel = el('div', { class: 'sim-panel' });
  layout.appendChild(panel);

  const pickerCard = el('div', { class: 'card' }, [
    el('div', { class: 'card-body', style: { padding: '12px 14px' } }, [
      el('div', { class: 'field-label', style: { marginBottom: '8px' }, text: '当前爆破设计' }),
      designPicker((id) => onDesignChanged(id)),
    ]),
  ]);
  panel.appendChild(pickerCard);

  // 播放控制
  const playBtn = el('button', { class: 'btn btn-primary btn-lg', text: '⏸ 暂停' });
  const resetBtn = el('button', { class: 'btn btn-lg', title: '复位到起爆前', on: { click: () => { view?.reset(); setStatus('paused'); logLines.length = 0; logBox.innerHTML = ''; marks.innerHTML = ''; doneBanner.style.display = 'none'; runStore.lastRun = null; toast('仿真已复位'); } } }, ['↺ 复位']);
  const playCard = el('div', { class: 'card' }, [
    el('div', { class: 'card-body' }, [
      el('div', { class: 'play-row' }, [playBtn, resetBtn]),
      el('div', { class: 'field-label', style: { margin: '14px 0 7px' }, text: '慢放 / 快放时间倍率' }),
      (() => {
        const scales = [0.1, 0.25, 0.5, 1, 2];
        const group = el('div', { class: 'btn-group', style: { width: '100%' } });
        scales.forEach((s) => {
          const b = el('button', { class: 'btn btn-sm' + (s === 1 ? ' active' : ''), text: s + '×', on: { click: () => {
            view?.setTimeScale(s);
            group.querySelectorAll('.btn').forEach((x) => x.classList.remove('active'));
            b.classList.add('active');
          } } });
          group.appendChild(b);
        });
        return group;
      })(),
      el('div', { class: 'field-label', style: { margin: '14px 0 7px' }, text: '相机视角' }),
      el('div', { class: 'btn-group', style: { width: '100%' } }, [
        camBtn('透视', 'perspective'), camBtn('正视', 'front'), camBtn('俯视', 'top'), camBtn('侧视', 'side'),
      ]),
      el('div', { class: 'grid grid-2', style: { gap: '4px 10px', marginTop: '12px' } }, [
        toggle('显示炮孔标记', true, (v) => { if (view) view.showMarkers = v; }),
        toggle('显示警戒圈', true, (v) => { if (view) view.showWarning = v; }),
        toggle('爆效（闪光/冲击波）', true, (v) => { if (view) view.showFx = v; }),
        toggle('自动环绕', false, (v) => { if (view) view.autoRotate = v; }),
      ]),
      el('div', { class: 'field-hint', style: { marginTop: '10px', lineHeight: 1.6 }, text: '鼠标左键拖拽旋转 · 右键/Shift 拖拽平移 · 滚轮缩放；慢放可看清逐孔破碎与抛掷。' }),
    ]),
  ]);
  panel.appendChild(playCard);

  // 实时指标（值节点提前创建，供 onStats 更新）
  const fpsMini = el('span', { class: 'mono', text: '--' });
  const frameMini = el('span', { class: 'mono', text: '--' });
  const settleMini = el('span', { class: 'mono', text: '0' });
  const flyMini = el('span', { class: 'mono', text: '0.0m' });
  function miniMetric(label: string, value: HTMLElement, tone = ''): HTMLElement {
    return el('div', { class: `metric ${tone}` }, [
      el('div', { class: 'metric-label', text: label }),
      el('div', { class: 'metric-value', style: { fontSize: '19px' } }, [value]),
    ]);
  }
  const metricBody = el('div', { class: 'card-body' }, [
    el('div', { class: 'metric-grid' }, [
      miniMetric('FPS', fpsMini, 'fps-good'),
      miniMetric('物理/渲染帧时', frameMini, ''),
      miniMetric('已堆积岩块', settleMini, 'accent'),
      miniMetric('飞石最远距离', flyMini, 'red'),
    ]),
  ]);
  panel.appendChild(card('实时性能与状态（目标 5 万岩块 ≥30 FPS）', metricBody));

  // 事件日志
  const logBox = el('div', { class: 'log-box', id: 'blast-log' });
  panel.appendChild(card('起爆事件日志', logBox));

  // ---------- 状态与引擎 ----------
  let view: SimView | null = null;
  let renderer: WebGPURenderer | null = null;
  const logLines: string[] = [];
  let loggedEvents = 0;
  let disposed = false;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const blast = (): any => (window as any).__blast ?? null;

  function chip(label: string, value: HTMLElement, tone = ''): HTMLElement {
    return el('div', { class: 'hud-chip' }, [el('span', { text: label }), value]);
  }
  function toggle(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
    const cb = el('input', { attrs: { type: 'checkbox' }, checked }) as HTMLInputElement;
    cb.addEventListener('change', () => onChange(cb.checked));
    return el('label', { class: 'check-row' }, [cb, el('span', { text: label })]);
  }
  function camBtn(label: string, preset: 'perspective' | 'front' | 'top' | 'side'): HTMLElement {
    return el('button', { class: 'btn btn-sm', text: label, on: { click: () => view?.presetCamera(preset) } });
  }

  function setStatus(mode: 'running' | 'paused' | 'done'): void {
    statusBadge.className = 'hud-badge ' + (mode === 'running' ? 'badge-running' : mode === 'paused' ? 'badge-paused' : 'badge-done');
    statusBadge.textContent = mode === 'running' ? '● 仿真运行中' : mode === 'paused' ? '⏸ 已暂停' : '✓ 仿真完成';
    playBtn.textContent = view?.playing ? '⏸ 暂停' : '▶ 播放';
  }

  playBtn.addEventListener('click', () => {
    if (!view) return;
    if (view.sim.finished) { // 完成后点播放 = 重新运行
      view.reset(); doneBanner.style.display = 'none'; runStore.lastRun = null; buildMarks(); loggedEvents = 0; logBox.innerHTML = '';
      view.setPlaying(true); setStatus('running'); return;
    }
    view.setPlaying(!view.playing);
    setStatus(view.playing ? 'running' : 'paused');
  });

  function buildMarks(): void {
    marks.innerHTML = '';
    const d = app.currentDesign()!;
    const total = Math.max(7, Math.max(...Object.values(d.network.delays)) / 1000 + 6);
    for (const h of view?.sim.holes ?? []) {
      const m = el('div', { class: 'timeline-mark', style: { left: `${(h.delayMs / 1000 / total) * 100}%` } });
      marks.appendChild(m);
    }
    progressFill.dataset.total = String(total);
  }

  function onDesignChanged(_id: string): void {
    const d = app.currentDesign();
    if (!d || !view) return;
    runStore.lastRun = null;
    doneBanner.style.display = 'none';
    logLines.length = 0; loggedEvents = 0; logBox.innerHTML = '';
    view.loadDesign(d);
    view.setTimeScale(1);
    buildMarks();
    setStatus('running');
    toast(`已切换方案「${d.name}」`, 'info');
  }

  function onStats(s: ViewStats): void {
    const fpsClass = s.fps >= 50 ? 'fps-good' : s.fps >= 30 ? 'fps-mid' : 'fps-bad';
    fpsVal.textContent = s.fps.toFixed(0);
    fpsVal.className = fpsClass;
    if (fpsMini) fpsMini.textContent = s.fps.toFixed(0) + ' fps';
    if (fpsMini) fpsMini.style.color = s.fps >= 30 ? 'var(--green)' : 'var(--red)';
    frameVal.textContent = s.frameMs.toFixed(1) + 'ms';
    if (frameMini) frameMini.textContent = s.frameMs.toFixed(1) + 'ms';
    timeVal.textContent = s.simTime.toFixed(2) + 's';
    statFired.textContent = `${s.fired}/${view?.sim.holes.length ?? 0}`;
    statFly.textContent = s.flying.toLocaleString();
    statSettle.textContent = s.settled.toLocaleString();
    if (settleMini) settleMini.textContent = s.settled.toLocaleString();
    statFlyrock.textContent = s.liveFlyrock.toFixed(1) + 'm';
    if (flyMini) flyMini.textContent = s.liveFlyrock.toFixed(1) + 'm';
    const total = parseFloat(progressFill.dataset.total || '7');
    progressFill.style.width = `${Math.min(100, (s.simTime / total) * 100)}%`;

    // 新增起爆日志
    const evs = view?.sim.events ?? [];
    while (loggedEvents < evs.length) {
      const e = evs[loggedEvents];
      const hole = view!.sim.holes[e.holeIndex];
      appendLog(`t=${e.t.toFixed(2)}s  ${hole.id} 起爆  Q=${e.charge}kg  同步度=${e.syncN.toFixed(2)}`);
      loggedEvents++;
    }
    if (s.finished && doneBanner.style.display === 'none' && !runStore.lastRun) {
      handleFinish();
    }
  }

  function appendLog(line: string): void {
    logLines.push(line);
    const div = el('div', { class: 'log-line fire' }, [el('span', { class: 't', text: '●' }), document.createTextNode(line)]);
    logBox.appendChild(div);
    while (logBox.children.length > 60) logBox.removeChild(logBox.firstChild!);
    logBox.scrollTop = logBox.scrollHeight;
  }

  function handleFinish(): void {
    if (!view) return;
    setStatus('done');
    progressFill.style.width = '100%';
    appendLog('全部孔已起爆，50000 岩块堆积完成，生成爆堆分析…');
    try {
      const t0 = performance.now();
      const result = analyzeSimulation(view.sim, view.design, performance.now() - t0);
      const run: SimRun = { design: view.design, seed: view.sim.seed, sim: view.sim, result, finishedAt: Date.now() };
      runStore.lastRun = run;
      doneBanner.style.display = 'flex';
      const api = blast();
      if (api) api.lastRun = run;
    } catch (e) {
      console.error('分析失败', e);
      toast('爆堆分析生成失败：' + (e instanceof Error ? e.message : String(e)), 'err');
    }
  }

  // ---------- 启动 WebGPU ----------
  (async () => {
    try {
      renderer = new WebGPURenderer();
      await renderer.init(canvas);
      loading.remove();
      blast()?.setBackendBadge?.(true, 'WebGPU 运行中');
      const d = app.currentDesign();
      if (!d) throw new Error('没有可用设计方案');
      view = new SimView(canvas, renderer, d);
      view.onStats = onStats;
      buildMarks();
      const api = blast();
      if (api) api.view = view;
      appendLog('仿真就绪：50000 岩块 · WebGPU 实例化渲染 · 物理步长 1/120s');
      appendLog(`方案「${d.name}」：${d.drill.rows}排×${d.drill.columns}孔，延时组 ${new Set(Object.values(d.network.delays)).size} 组`);
    } catch (e) {
      console.error('WebGPU 初始化失败', e);
      loading.innerHTML = '';
      loading.appendChild(el('div', { class: 'card', style: { padding: '24px 28px', maxWidth: '460px', textAlign: 'center' } }, [
        el('div', { style: { fontSize: '34px' }, text: '⚠️' }),
        el('h3', { text: 'WebGPU 不可用' }),
        el('p', { class: 'muted small', style: { lineHeight: 1.7 }, text: e instanceof Error ? e.message : String(e) }),
        el('p', { class: 'muted small', text: '请使用最新版 Chrome / Edge（113+）并确认显卡驱动支持 WebGPU；本应用的物理与分析核心仍可在「爆堆分析/方案对比」页无头运行。' }),
      ]));
      blast()?.setBackendBadge?.(false, 'WebGPU 不可用');
    }
  })();

  return () => {
    disposed = true;
    try { view?.dispose(); } catch { /* noop */ }
    try { renderer?.dispose(); } catch { /* noop */ }
    const api = blast();
    if (api?.view) api.view = null;
  };
}
