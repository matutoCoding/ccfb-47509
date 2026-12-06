import type { AppCtx } from '../context';
import type { SimResult } from '../../core/types';
import { BlastEngine } from '../../core/engine';
import { buildResult } from '../../core/analyze';
import { WebGPUScene, OrbitCamera, isWebGPUSupported } from '../../gpu/renderer';
import { drawFallback2D } from '../../gpu/canvas2d-view';

const RATES = [0.25, 0.5, 1, 2];

export function mountSimPage(root: HTMLElement, ctx: AppCtx): () => void {
  const d0 = ctx.current();
  root.innerHTML = `
    <div class="sim-layout">
      <div class="sim-stage" id="stage">
        <canvas class="webgpu" id="gpuCanvas"></canvas>
        <canvas class="webgpu" id="fbCanvas" style="display:none"></canvas>
        <div class="sim-loading" id="loading">
          <div class="spinner"></div>
          <div id="loadingText">正在初始化 WebGPU 渲染器并生成 ${d0.sim.rockCount.toLocaleString()} 个岩块…</div>
        </div>
        <div class="sim-hud">
          <div class="hud-chip" id="hudFps">FPS <b>--</b></div>
          <div class="hud-chip" id="hudState">状态 <b>设计预览</b></div>
          <div class="hud-chip">仿真时间 <b id="hudTime">0.0s</b></div>
          <div class="hud-chip">沉降 <b id="hudSettle">0/0</b></div>
          <div class="hud-chip warn">飞石最远 <b id="hudFly">0m</b></div>
        </div>
        <div class="sim-side">
          <h3>实时数据</h3>
          <div class="side-row"><span>岩块总数</span><b id="sdN">${d0.sim.rockCount.toLocaleString()}</b></div>
          <div class="side-row"><span>运动中</span><b id="sdActive">0</b></div>
          <div class="side-row"><span>已起爆孔</span><b id="sdFired">0/0</b></div>
          <div class="progress-bar"><i id="fireBar"></i></div>
          <div class="side-row"><span>飞石最远距离</span><b id="sdFly">0.0 m</b></div>
          <div class="side-row"><span>建议警戒半径</span><b id="sdWarn">--</b></div>
          <div class="side-row"><span>渲染</span><b id="sdRenderer">WebGPU</b></div>
          <h3 style="margin-top:12px">视角</h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn sm" data-act="cam" data-p="front">正面</button>
            <button class="btn sm" data-act="cam" data-p="corner">斜视</button>
            <button class="btn sm" data-act="cam" data-p="top">俯视</button>
            <button class="btn sm" data-act="cam" data-p="side">侧视</button>
            <button class="btn sm" data-act="cam" data-p="wide">全景</button>
          </div>
          <div class="hint" style="margin-top:10px">左键拖拽旋转 · 滚轮缩放 · 右键/Shift 拖拽平移</div>
        </div>
      </div>
      <div class="sim-controls">
        <button class="btn primary" id="playBtn" data-act="play" style="min-width:132px">▶ 开始爆破</button>
        <button class="btn" data-act="reset">↺ 重置</button>
        <div class="rate-group" id="rateGroup">
          ${RATES.map((r) => `<button data-act="rate" data-r="${r}" class="${r === (d0.sim.playbackRate || 1) ? 'on' : ''}">${r}×</button>`).join('')}
        </div>
        <label class="view-toggle">岩块数
          <select class="ctrl-select" id="rockCountSel" style="width:110px">
            <option value="10000" ${d0.sim.rockCount === 10000 ? 'selected' : ''}>1 万</option>
            <option value="25000" ${d0.sim.rockCount === 25000 ? 'selected' : ''}>2.5 万</option>
            <option value="50000" ${d0.sim.rockCount === 50000 ? 'selected' : ''}>5 万（目标）</option>
          </select>
        </label>
        <label class="view-toggle"><input type="checkbox" id="tgHoles" checked> 炮孔/延时</label>
        <label class="view-toggle"><input type="checkbox" id="tgWarn" checked> 警戒圈</label>
        <label class="view-toggle"><input type="checkbox" id="tgRotate"> 自动旋转</label>
        <div style="flex:1"></div>
        <button class="btn cyan" id="gotoAnalysisBtn" data-act="goto-analysis">爆堆分析 →</button>
      </div>
    </div>`;

  const stage = root.querySelector<HTMLElement>('#stage')!;
  const gpuCanvas = root.querySelector<HTMLCanvasElement>('#gpuCanvas')!;
  const fbCanvas = root.querySelector<HTMLCanvasElement>('#fbCanvas')!;
  const loading = root.querySelector<HTMLElement>('#loading')!;
  const loadingText = root.querySelector<HTMLElement>('#loadingText')!;
  const playBtn = root.querySelector<HTMLButtonElement>('#playBtn')!;
  const rockSel = root.querySelector<HTMLSelectElement>('#rockCountSel')!;
  const tgHoles = root.querySelector<HTMLInputElement>('#tgHoles')!;
  const tgWarn = root.querySelector<HTMLInputElement>('#tgWarn')!;
  const tgRotate = root.querySelector<HTMLInputElement>('#tgRotate')!;
  const fpsChip = root.querySelector<HTMLElement>('#hudFps')!;
  const stateChip = root.querySelector<HTMLElement>('#hudState')!;
  const hudTime = root.querySelector<HTMLElement>('#hudTime')!;
  const hudSettle = root.querySelector<HTMLElement>('#hudSettle')!;
  const hudFly = root.querySelector<HTMLElement>('#hudFly')!;
  const sdN = root.querySelector<HTMLElement>('#sdN')!;
  const sdActive = root.querySelector<HTMLElement>('#sdActive')!;
  const sdFired = root.querySelector<HTMLElement>('#sdFired')!;
  const fireBar = root.querySelector<HTMLElement>('#fireBar')!;
  const sdFly = root.querySelector<HTMLElement>('#sdFly')!;
  const sdWarn = root.querySelector<HTMLElement>('#sdWarn')!;
  const sdRenderer = root.querySelector<HTMLElement>('#sdRenderer')!;

  let scene: WebGPUScene | null = null;
  let cam: OrbitCamera | null = null;
  let engine = new BlastEngine(ctx.current(), ctx.current().sim.rockCount);
  let raf = 0;
  let last = performance.now();
  let fps = 60;
  let hudAcc = 0;
  let running = false;
  let started = false;
  let finishHandled = false;
  let rate = ctx.current().sim.playbackRate || 1;
  let showHoles = true;
  let showWarning = true;
  let use2D = !isWebGPUSupported();
  let destroyed = false;
  let offAct: (() => void) | null = null;

  const warnRadius = (): number => {
    const f = ctx.current().sim.safetyFactor ?? 1.3;
    return Math.max(20, Math.ceil((engine.flyMax * f) / 5) * 5);
  };

  const updatePlayBtn = () => {
    if (engine.finished) playBtn.textContent = '▶ 重新爆破';
    else if (running) playBtn.textContent = '⏸ 暂停';
    else if (started) playBtn.textContent = '▶ 继续';
    else playBtn.textContent = '▶ 开始爆破';
  };

  const handleFinish = () => {
    if (finishHandled) return;
    finishHandled = true;
    running = false;
    started = true;
    updatePlayBtn();
    try {
      const result = buildResult(ctx.current(), engine);
      void ctx.saveResult(result);
      ctx.toast(`仿真完成：飞石最远 ${result.metrics.flyrockMaxDist}m，装载评分 ${result.metrics.loadingScore}`);
    } catch (e) {
      console.error(e);
      ctx.toast('结果统计失败：' + (e as Error).message, 'err');
    }
  };

  const updateHud = () => {
    const fpsV = Math.round(fps);
    fpsChip.innerHTML = `FPS <b style="color:${fpsV >= 50 ? 'var(--green)' : fpsV >= 30 ? 'var(--yellow)' : 'var(--red)'}">${fpsV}</b>`;
    const st = engine.finished ? '仿真完成' : running ? '爆破进行中' : started ? '已暂停' : '设计预览';
    stateChip.innerHTML = `状态 <b>${st}</b>`;
    hudTime.textContent = engine.t.toFixed(1) + 's';
    hudSettle.textContent = `${engine.settleCount.toLocaleString()}/${engine.N.toLocaleString()}`;
    hudFly.textContent = engine.flyMax.toFixed(0) + 'm';
    sdN.textContent = engine.N.toLocaleString();
    let active = 0;
    for (let i = 0; i < engine.N; i++) if (engine.state[i] === 1) active++;
    sdActive.textContent = active.toLocaleString();
    sdFired.textContent = `${engine.events.length}/${engine.holes.length}`;
    fireBar.style.width = `${(engine.events.length / Math.max(1, engine.holes.length)) * 100}%`;
    sdFly.textContent = engine.flyMax.toFixed(1) + ' m';
    sdWarn.textContent = started ? warnRadius() + ' m' : (ctx.current().result?.metrics.safetyRadius ? ctx.current().result!.metrics.safetyRadius + ' m（上次）' : '--');
  };

  const loop = (now: number) => {
    if (destroyed) return;
    raf = requestAnimationFrame(loop);
    const rawDt = (now - last) / 1000;
    last = now;
    const dt = Math.min(rawDt, 0.05);
    if (rawDt > 0) fps = fps * 0.92 + (1 / Math.max(rawDt, 1e-3)) * 0.08;
    cam?.update(dt);
    if (running && !engine.finished) {
      engine.advance(dt, rate);
      if (engine.finished) handleFinish();
    }
    const wr = started ? warnRadius() : (ctx.current().result?.metrics.safetyRadius ?? 0);
    if (scene && cam) {
      scene.render(engine, cam, ctx.current().bench.azimuth, {
        drawRocks: started, showHoles, showWarning: showWarning && (started || !!ctx.current().result), warningRadius: wr,
      });
    } else if (use2D) {
      drawFallback2D(fbCanvas, engine, { drawRocks: started, showHoles, warningRadius: wr });
    }
    hudAcc += dt;
    if (hudAcc > 0.2) { hudAcc = 0; updateHud(); }
  };
  raf = requestAnimationFrame(loop);

  // 初始化 WebGPU
  if (!use2D) {
    WebGPUScene.create(gpuCanvas, ctx.current())
      .then((s) => {
        if (destroyed) { s.dispose(); return; }
        scene = s;
        cam = new OrbitCamera(gpuCanvas);
        cam.target = [0, 5, 2];
        cam.yaw = -0.5;
        cam.pitch = 0.46;
        cam.dist = 150;
        sdRenderer.textContent = 'WebGPU 实例化';
        loading.style.display = 'none';
      })
      .catch((err) => {
        console.warn('WebGPU 初始化失败，回退 Canvas2D', err);
        use2D = true;
        gpuCanvas.style.display = 'none';
        fbCanvas.style.display = 'block';
        sdRenderer.textContent = 'Canvas2D 回退';
        loadingText.textContent = 'WebGPU 不可用，已切换 Canvas2D 顶视回退（建议使用 Chrome/Edge 启用 WebGPU）';
        setTimeout(() => { if (!destroyed) loading.style.display = 'none'; }, 1600);
        ctx.toast('WebGPU 不可用，已使用 2D 回退视图', 'err');
      });
  } else {
    gpuCanvas.style.display = 'none';
    fbCanvas.style.display = 'block';
    sdRenderer.textContent = 'Canvas2D 回退';
    loadingText.textContent = '当前浏览器不支持 WebGPU，使用 Canvas2D 顶视回退';
    setTimeout(() => { if (!destroyed) loading.style.display = 'none'; }, 1200);
  }

  rockSel.addEventListener('change', () => {
    const n = Number(rockSel.value);
    ctx.mutate((dd) => { dd.sim.rockCount = n; });
    engine = new BlastEngine(ctx.current(), n);
    started = false; running = false; finishHandled = false;
    scene?.setRockCount(n);
    updatePlayBtn(); updateHud();
    ctx.toast(`已切换为 ${n.toLocaleString()} 岩块，点击「开始爆破」`);
  });
  tgHoles.addEventListener('change', () => { showHoles = tgHoles.checked; });
  tgWarn.addEventListener('change', () => { showWarning = tgWarn.checked; });
  tgRotate.addEventListener('change', () => { if (cam) cam.autoRotate = tgRotate.checked; });

  offAct = (() => {
    const fn = (e: Event) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el || !root.contains(el)) return;
      const act = el.dataset.act!;
      if (act === 'play') {
        if (!started || engine.finished) {
          engine = new BlastEngine(ctx.current(), ctx.current().sim.rockCount);
          scene?.setRockCount(engine.N);
          finishHandled = false;
          started = true;
          running = true;
          last = performance.now();
        } else {
          running = !running;
        }
        updatePlayBtn();
      } else if (act === 'reset') {
        engine = new BlastEngine(ctx.current(), ctx.current().sim.rockCount);
        scene?.setRockCount(engine.N);
        started = false; running = false; finishHandled = false;
        updatePlayBtn(); updateHud();
      } else if (act === 'rate') {
        rate = Number(el.dataset.r);
        root.querySelectorAll<HTMLElement>(`#rateGroup [data-act="rate"]`).forEach((b) => b.classList.toggle('on', Number(b.dataset.r) === rate));
        ctx.mutate((dd) => { dd.sim.playbackRate = rate; });
      } else if (act === 'cam') {
        cam?.preset(el.dataset.p as 'front' | 'top' | 'side' | 'corner' | 'wide');
      } else if (act === 'goto-analysis') {
        if (engine.finished || ctx.current().result) {
          if (engine.finished && !finishHandled) handleFinish();
          ctx.go('analysis');
        } else {
          ctx.toast('请先运行一次爆破仿真', 'err');
        }
      }
    };
    root.addEventListener('click', fn);
    return () => root.removeEventListener('click', fn);
  })();

  updatePlayBtn();
  updateHud();

  return () => {
    destroyed = true;
    cancelAnimationFrame(raf);
    offAct?.();
    tgHoles.removeEventListener('change', () => {});
    cam?.dispose();
    scene?.dispose();
  };
}
