import type { AppCtx } from '../context';
import type { SimResult } from '../../core/types';
import { drawHistogram, drawProfile, drawHeatmap } from '../charts';
import { onAct } from '../fields';
import { runAsync } from '../../core/runner';
import { buildHoles } from '../../core/design';
import { countBeyondRadius } from '../../core/analyze';

export function mountAnalysisPage(root: HTMLElement, ctx: AppCtx): () => void {
  let offAct: (() => void) | null = null;
  let running = false;

  const render = () => {
    const d = ctx.current();
    const r = d.result;

    if (!r) {
      root.innerHTML = `
        <div class="page-head">
          <div><h1>⑥ 爆堆分析</h1><div class="sub">块度分布、爆堆剖面与平面形态、飞石与警戒范围、铲装效率评分。结果来自最近一次仿真。</div></div>
          <div class="actions"><button class="btn primary" data-act="run">▶ 立即运行仿真（无头计算）</button><button class="btn" data-act="go-sim">去 3D 仿真页</button></div>
        </div>
        <div class="card empty-state">
          <div class="big">📊</div>
          <div style="font-size:15px;color:var(--text);margin-bottom:6px">当前方案「${d.name}」还没有仿真结果</div>
          <div class="hint" style="max-width:560px;margin:0 auto 18px">可在「爆破仿真」页观看 5 万岩块慢放并自动保存结果，或在此直接运行无头计算（约 1–3 秒）。</div>
          <button class="btn primary" data-act="run">▶ 运行 ${d.sim.rockCount.toLocaleString()} 岩块仿真</button>
          <div id="runProgress"></div>
        </div>`;
      bindRunButton();
      return;
    }

    const m = r.metrics;
    const center = buildHoles(d.bench, d.holes).center;
    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>⑥ 爆堆分析 <span class="badge builtin" style="margin-left:8px">${d.name}</span></h1>
          <div class="sub">仿真岩块 ${r.rockCount.toLocaleString()} 个 · 起爆跨度 ${m.networkSpanMs}ms · 仿真时长 ${m.durationS}s · 结果生成于 ${new Date(r.ranAt).toLocaleTimeString()}</div>
        </div>
        <div class="actions">
          <button class="btn" data-act="go-sim">🎥 3D 回放</button>
          <button class="btn" data-act="go-compare">⚖ 方案对比</button>
          <button class="btn primary" data-act="run">↻ 重新计算</button>
        </div>
      </div>
      <div id="runProgress"></div>

      <div class="metric-grid" style="margin-bottom:14px">
        <div class="metric red"><div class="m-label">飞石最远距离</div><div class="m-value">${m.flyrockMaxDist}<span class="m-unit">m</span></div><div class="m-sub">超坡趾 ${m.flyrockFromToe}m</div></div>
        <div class="metric yellow"><div class="m-label">建议警戒半径</div><div class="m-value">${m.safetyRadius}<span class="m-unit">m</span></div><div class="m-sub">安全系数 ${d.sim.safetyFactor ?? 1.3}</div></div>
        <div class="metric cyan"><div class="m-label">爆堆长 × 宽</div><div class="m-value" style="font-size:19px">${m.pileLengthX}×${m.pileWidthZ}<span class="m-unit">m</span></div><div class="m-sub">最大堆高 ${m.pileMaxHeight}m</div></div>
        <div class="metric ${m.boulderRatio > 10 ? 'red' : 'green'}"><div class="m-label">大块率 (&gt;800mm)</div><div class="m-value">${m.boulderRatio}<span class="m-unit">%</span></div><div class="m-sub">d50 ${m.d50}mm / d80 ${m.d80}mm</div></div>
        <div class="metric accent"><div class="m-label">铲装效率评分</div><div class="m-value">${m.loadingScore}<span class="m-unit">/100</span></div><div class="m-sub">形态 ${m.shapeScore} · 序列 ${m.sequenceScore}</div></div>
        <div class="metric purple"><div class="m-label">松散系数</div><div class="m-value">${m.swellFactor}</div><div class="m-sub">平均块径 ${m.meanSizeMm}mm</div></div>
      </div>

      <div class="two-col-charts">
        <div class="card"><div class="chart-title">块度分布<span>Rosin-Rammler 抽样统计 · 柱=岩块数，线=累积通过率</span></div><div class="chart-box"><canvas id="histCanvas"></canvas></div></div>
        <div class="card"><div class="chart-title">爆堆纵剖面<span>沿推进方向 z，取 x 向堆积包络</span></div><div class="chart-box"><canvas id="profileCanvas"></canvas></div></div>
      </div>

      <div class="card" style="margin-top:14px">
        <div class="chart-title">爆堆平面形态与飞石分布<span>热力=堆积厚度；红点=远距飞石；黄圈=警戒范围</span></div>
        <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:10px">
          <label class="view-toggle" style="font-size:13px">警戒半径
            <input type="range" id="warnSlider" min="30" max="220" step="5" value="${r.warningRadius ?? m.safetyRadius}" style="width:260px">
            <b id="warnVal" class="mono" style="color:var(--yellow);min-width:64px">${r.warningRadius ?? m.safetyRadius} m</b>
          </label>
          <span class="hint" id="beyondText"></span>
        </div>
        <div class="chart-box"><canvas id="heatCanvas"></canvas></div>
      </div>

      <div class="card" style="margin-top:14px">
        <h2>工程结论与建议</h2>
        <ul class="verdict-list" style="margin-top:10px">
          ${r.verdict.map((v) => `<li class="${v.includes('偏高') || v.includes('偏大') || v.includes('过宽') || v.includes('过散') || v.includes('偏集中') || v.includes('风险') ? 'warn' : v.includes('良好') || v.includes('均匀') || v.includes('利于') ? 'good' : ''}">${v}</li>`).join('')}
        </ul>
      </div>`;

    const hist = root.querySelector<HTMLCanvasElement>('#histCanvas')!;
    const prof = root.querySelector<HTMLCanvasElement>('#profileCanvas')!;
    const heat = root.querySelector<HTMLCanvasElement>('#heatCanvas')!;
    const slider = root.querySelector<HTMLInputElement>('#warnSlider')!;
    const warnVal = root.querySelector<HTMLElement>('#warnVal')!;
    const beyondText = root.querySelector<HTMLElement>('#beyondText')!;

    drawHistogram(hist, r.sizeBins, r.sizeCum);
    drawProfile(prof, r.profile, d.bench);
    const drawHeat = (radius: number) => {
      drawHeatmap(heat, r.heatmap, {
        flyPoints: r.flyrockPoints,
        warningRadius: radius,
        center,
        maxD: m.flyrockMaxDist,
      });
      const beyond = countBeyondRadius(r, radius);
      beyondText.innerHTML = `半径 ${radius}m 外的岩块峰值样本数：<b style="color:${beyond > 0 ? 'var(--red)' : 'var(--green)'}">${beyond.toLocaleString()}</b>（按全部 ${r.rockCount.toLocaleString()} 块的最大飞行距离统计）`;
    };
    drawHeat(Number(slider.value));
    slider.addEventListener('input', () => {
      warnVal.textContent = slider.value + ' m';
      drawHeat(Number(slider.value));
    });

    bindRunButton();
  };

  const bindRunButton = () => {
    offAct?.();
    offAct = onAct(root, async (act) => {
      if (act === 'go-sim') ctx.go('sim');
      if (act === 'go-compare') ctx.go('compare');
      if (act === 'run' && !running) {
        running = true;
        const d = ctx.current();
        const prog = root.querySelector<HTMLElement>('#runProgress');
        if (prog) prog.innerHTML = `<div class="card" style="padding:14px 18px"><div class="hint" id="progText">正在运行 ${d.sim.rockCount.toLocaleString()} 岩块仿真…</div><div class="progress-bar"><i id="progBar" style="width:2%"></i></div></div>`;
        try {
          const handle = await runAsync(d, d.sim.rockCount, (p, stage) => {
            const bar = root.querySelector<HTMLElement>('#progBar');
            const txt = root.querySelector<HTMLElement>('#progText');
            if (bar) bar.style.width = Math.round(p * 100) + '%';
            if (txt) txt.textContent = stage;
          });
          await ctx.saveResult(handle.result);
          ctx.toast('分析完成，结果已存入 IndexedDB');
          render();
        } catch (e) {
          console.error(e);
          ctx.toast('仿真失败：' + (e as Error).message, 'err');
          running = false;
        }
      }
    });
  };

  render();
  return () => offAct?.();
}
