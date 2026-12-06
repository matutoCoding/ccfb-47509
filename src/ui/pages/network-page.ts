import type { AppCtx } from '../context';
import { sliderHtml, bindFields, onAct } from '../fields';
import { drawPlan } from '../schematic';
import { resolveHoles, evaluateNetwork } from '../../core/network-model';
import { clamp } from '../../core/mathx';

const PATTERNS: { id: string; name: string; desc: string }[] = [
  { id: 'simultaneous', name: '齐发起爆', desc: '所有孔 0ms' },
  { id: 'row', name: '逐排起爆', desc: '排间延时' },
  { id: 'hole', name: '逐孔起爆', desc: '排+孔延时' },
  { id: 'diagonal', name: '斜线波浪', desc: '平面推进波' },
];
const QUICK_GAPS = [0, 15, 25, 42, 70, 110];

export function mountNetworkPage(root: HTMLElement, ctx: AppCtx): () => void {
  let offAct: (() => void) | null = null;

  const render = () => {
    const d = ctx.current();
    const net = d.network;
    const holes = resolveHoles(d);
    const evalNet = evaluateNetwork(d, holes);
    const maxDelay = Math.max(1, ...holes.map((h) => h.delayMs));

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>④ 起爆顺序与延时网路</h1>
          <div class="sub">延时是本平台最敏感的设计变量：它决定孔间应力叠加、递进自由面与波浪偏抛。修改后请运行仿真，在「爆堆分析 / 方案对比」中查看堆形、块度与飞石的变化。</div>
        </div>
        <div class="actions">
          <button class="btn" data-act="go-analysis">查看分析 →</button>
          <button class="btn primary" data-act="go-sim">▶ 运行爆破仿真</button>
        </div>
      </div>

      <div class="grid grid-form-view">
        <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
          <div class="card">
            <h2>网路形式 <span class="tag">Initiation</span></h2>
            <div class="preset-row" style="margin-bottom:10px">
              ${PATTERNS.map((p) => `<button class="preset-btn ${net.pattern === p.id ? 'on' : ''}" data-act="pattern" data-p="${p.id}" title="${p.desc}">${p.name}</button>`).join('')}
            </div>
            ${sliderHtml('network.rowDelayMs', '排间延时 Δt_row', 0, 150, 1, net.rowDelayMs, ' ms')}
            ${sliderHtml('network.holeDelayMs', '孔间延时 Δt_hole', 0, 80, 1, net.holeDelayMs, ' ms')}
            <div class="form-row cols-2" style="grid-template-columns:118px 1fr">
              <label>波浪推进方向</label>
              <div class="preset-row" style="margin:0">
                <button class="preset-btn ${net.waveDir === -1 ? 'on' : ''}" data-act="wave" data-dir="-1">← 沿 -x</button>
                <button class="preset-btn ${net.waveDir === 0 ? 'on' : ''}" data-act="wave" data-dir="0">对称中间→两边</button>
                <button class="preset-btn ${net.waveDir === 1 ? 'on' : ''}" data-act="wave" data-dir="1">沿 +x →</button>
              </div>
            </div>
            <div class="hint" style="margin-top:6px">
              经验窗口：排间 <b style="color:var(--green)">25–60ms</b>、孔间 <b style="color:var(--green)">15–30ms</b> 时递进自由面最充分；
              0ms 近齐发易导致爆堆集中、大块增多；≥90–110ms 失耦，爆堆离散、飞石增大。
            </div>
          </div>
          <div class="card">
            <h2>延时梯度快试 <span class="tag">Delay Sweep</span></h2>
            <p class="card-sub">同一台阶一键切换排间延时，随后到仿真页运行，或在「方案对比」页生成 6 组延时扫描与堆形热力图。</p>
            <div class="preset-row">
              ${QUICK_GAPS.map((g) => `<button class="preset-btn ${net.pattern === 'row' && net.rowDelayMs === g ? 'on' : ''}" data-act="quick-gap" data-ms="${g}">${g}ms</button>`).join('')}
            </div>
            <button class="btn cyan" data-act="go-compare">⚖ 在对比页跑延时敏感性实验</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
          <div class="card">
            <h2>孔网延时图 <span id="netScoreTag" class="tag">序列质量 ${evalNet.score}</span></h2>
            <canvas id="planCanvas" class="canvas-fill"></canvas>
            <div id="timeline" style="margin-top:10px"></div>
          </div>
          <div class="card">
            <h2>网路评价</h2>
            <div id="netEval" class="kv-grid"></div>
            <div id="netAdvice" style="margin-top:12px"></div>
          </div>
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <h2>逐孔延时编辑表 <span class="tag">Custom Delays</span></h2>
        <p class="card-sub">直接修改任一孔的延时（ms）即切换为「自定义」网路；颜色与俯视图、3D 炮孔标记同步。</p>
        <div class="table-wrap" style="max-height:340px;overflow-y:auto">
          <table class="data" id="delayTable">
            <thead><tr><th>排 ＼ 列</th>${Array.from({ length: d.holes.cols }, (_, c) => `<th>第 ${c + 1} 列</th>`).join('')}</tr></thead>
            <tbody>
              ${Array.from({ length: d.holes.rows }, (_, r) => `
                <tr><th>第 ${r + 1} 排</th>
                  ${Array.from({ length: d.holes.cols }, (_, c) => {
                    const id = r * d.holes.cols + c;
                    const h = holes[id];
                    const t = clampColor(h.delayMs, maxDelay);
                    return `<td><div class="delay-cell"><span class="delay-dot" style="background:${t}"></span><input type="number" min="0" max="600" step="5" data-delay-id="${id}" value="${h.delayMs}"></div></td>`;
                  }).join('')}
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;

    const plan = root.querySelector<HTMLCanvasElement>('#planCanvas')!;
    const timeline = root.querySelector<HTMLElement>('#timeline')!;
    const netEval = root.querySelector<HTMLElement>('#netEval')!;
    const netAdvice = root.querySelector<HTMLElement>('#netAdvice')!;
    const scoreTag = root.querySelector<HTMLElement>('#netScoreTag')!;

    const renderTimeline = () => {
      const hs = resolveHoles(ctx.current());
      const max = Math.max(1, ...hs.map((h) => h.delayMs));
      timeline.innerHTML = Array.from({ length: ctx.current().holes.rows }, (_, r) => {
        const rowHoles = hs.filter((h) => h.row === r);
        const d0 = Math.min(...rowHoles.map((h) => h.delayMs));
        const d1 = Math.max(...rowHoles.map((h) => h.delayMs));
        return `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:11.5px;color:var(--muted)">
          <span style="width:52px">第${r + 1}排</span>
          <div style="position:relative;flex:1;height:14px;background:var(--bg-2);border-radius:4px;border:1px solid var(--line-soft)">
            <i style="position:absolute;left:${(d0 / max) * 100}%;width:${Math.max(1.2, ((d1 - d0) / max) * 100)}%;top:2px;bottom:2px;border-radius:3px;background:linear-gradient(90deg,#3ec6e0,#ff8a3d)"></i>
          </div>
          <span class="mono" style="width:96px;text-align:right">${d0.toFixed(0)}–${d1.toFixed(0)}ms</span>
        </div>`;
      }).join('') + `<div class="hint" style="margin-top:4px">网路总跨度 <b class="mono">${evalNet.spanMs} ms</b>（仿真中按 0.012 s/ms 拉伸为 ${(evalNet.spanMs * 0.012).toFixed(1)}s 起爆序列，便于慢放观察）</div>`;
    };

    const renderEval = () => {
      const ev = evaluateNetwork(ctx.current());
      scoreTag.textContent = `序列质量 ${ev.score}`;
      const syncHoles = ev.couplings.filter((c) => c.crossSyncN > 0.6).length;
      const chaosHoles = ev.couplings.filter((c) => c.chaosN > 0.5).length;
      const wave = ev.couplings.reduce((a, c) => a + c.waveBiasX, 0) / ev.couplings.length;
      netEval.innerHTML = [
        ['序列质量分', `${ev.score}/100`, ev.score >= 70 ? 'green' : ev.score >= 50 ? 'yellow' : 'red'],
        ['网路跨度', `${ev.spanMs} ms`, ''],
        ['近齐发孔', `${syncHoles} 个`, syncHoles > ev.couplings.length * 0.3 ? 'red' : ''],
        ['失耦孔', `${chaosHoles} 个`, chaosHoles > 0 ? 'yellow' : 'green'],
        ['平均侧向偏抛', `${wave >= 0 ? '+' : ''}${wave.toFixed(2)}`, Math.abs(wave) > 0.15 ? 'cyan' : ''],
      ].map(([k, v, cls]) => `<div class="kv"><div class="k">${k}</div><div class="v ${cls}" style="font-size:16px">${v}</div></div>`).join('');
      const advice: string[] = [];
      if (ev.score < 55 && ctx.current().network.pattern === 'simultaneous') advice.push('当前为齐发网路：建议改用「逐排」并设置 25–45ms 排间延时。');
      else if (ctx.current().network.rowDelayMs >= 90) advice.push('排间延时过大：建议降到 30–60ms，保持排间递进耦合。');
      else if (ev.score >= 70) advice.push('延时序列处于良好窗口：递进自由面充分，预期爆堆舒展、块度均匀、飞石受控。');
      if (Math.abs(wave) > 0.15) advice.push(`波浪方向将使爆堆质心向 ${wave < 0 ? '-x（先响端）' : '+x（先响端）'} 偏移，可在仿真/分析中核对。`);
      netAdvice.innerHTML = advice.map((a) => `<div class="warn-line ${a.includes('良好') ? 'ok-line' : ''}">${a}</div>`).join('');
    };

    const refreshViz = () => {
      drawPlan(plan, ctx.current());
      renderTimeline();
      renderEval();
    };

    bindFields(root, ctx, refreshViz);
    refreshViz();

    // 逐孔延时编辑
    root.querySelectorAll<HTMLInputElement>('[data-delay-id]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const id = Number(inp.dataset.delayId);
        const v = clamp(parseFloat(inp.value) || 0, 0, 600);
        ctx.mutate((dd) => {
          const hs = resolveHoles(dd);
          if (dd.network.customDelays.length !== hs.length) {
            dd.network.customDelays = hs.map((h) => h.delayMs);
          }
          dd.network.pattern = 'custom';
          dd.network.customDelays[id] = v;
        });
        const dot = inp.closest('.delay-cell')?.querySelector('.delay-dot');
        if (dot) (dot as HTMLElement).style.background = clampColor(v, maxDelay);
        refreshViz();
      });
    });

    offAct?.();
    offAct = onAct(root, (act, el) => {
      if (act === 'go-sim') ctx.go('sim');
      if (act === 'go-analysis') ctx.go('analysis');
      if (act === 'go-compare') ctx.go('compare');
      if (act === 'pattern') {
        const p = el.dataset.p!;
        ctx.mutate((dd) => {
          dd.network.pattern = p as typeof dd.network.pattern;
          if (p === 'simultaneous') { dd.network.rowDelayMs = 0; dd.network.holeDelayMs = 0; }
          if (p === 'row' && dd.network.rowDelayMs === 0) dd.network.rowDelayMs = 35;
          if ((p === 'hole' || p === 'diagonal') && dd.network.holeDelayMs === 0) dd.network.holeDelayMs = 25;
          dd.network.customDelays = [];
        });
        render();
      }
      if (act === 'wave') {
        ctx.mutate((dd) => { dd.network.waveDir = Number(el.dataset.dir) as -1 | 0 | 1; dd.network.pattern = 'diagonal'; });
        render();
      }
      if (act === 'quick-gap') {
        const ms = Number(el.dataset.ms);
        ctx.mutate((dd) => { dd.network.pattern = 'row'; dd.network.rowDelayMs = ms; dd.network.holeDelayMs = 0; dd.network.customDelays = []; });
        ctx.toast(`已设置排间延时 ${ms}ms，可前往「爆破仿真」运行对比`);
        render();
      }
    });
  };

  render();
  return () => offAct?.();
}

function clampColor(ms: number, max: number): string {
  const t = Math.max(0, Math.min(1, ms / Math.max(1, max)));
  const stops: [number, [number, number, number]][] = [
    [0, [90, 153, 255]], [0.33, [51, 230, 217]], [0.6, [115, 217, 89]],
    [0.8, [255, 199, 64]], [1, [255, 82, 64]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const k = (t - t0) / (t1 - t0);
      return `rgb(${Math.round(c0[0] + (c1[0] - c0[0]) * k)},${Math.round(c0[1] + (c1[1] - c0[1]) * k)},${Math.round(c0[2] + (c1[2] - c0[2]) * k)})`;
    }
  }
  return 'rgb(255,82,64)';
}
