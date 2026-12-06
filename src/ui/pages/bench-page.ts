import type { AppCtx } from '../context';
import { sliderHtml } from '../fields';
import { bindFields, onAct } from '../fields';
import { drawPlan, drawSection } from '../schematic';
import { buildHoles } from '../../core/design';

export function mountBenchPage(root: HTMLElement, ctx: AppCtx): () => void {
  const d = ctx.current();
  root.innerHTML = `
    <div class="page-head">
      <div>
        <h1>① 台阶几何与自由面</h1>
        <div class="sub">按台阶高度、坡面角与自由面建立露天采场台阶。坐标系：x 沿台阶走向，+z 指向正面自由面（抛掷主方向），y 向上。方位角用于 3D 场景整体转向。</div>
      </div>
      <div class="actions">
        <button class="btn" data-act="reset-seeds">↺ 恢复四个测试台阶</button>
        <button class="btn primary" data-act="go-holes">下一步：炮孔设计 →</button>
      </div>
    </div>
    <div class="grid grid-form-view">
      <div class="card">
        <h2>台阶参数 <span class="tag">Bench</span></h2>
        <p class="card-sub">坡面角为台阶坡面与水平面夹角；角越大坡面越陡，水平投影越短。</p>
        ${sliderHtml('bench.height', '台阶高度 H', 5, 24, 0.5, d.bench.height, ' m')}
        ${sliderHtml('bench.faceAngle', '坡面角 α', 50, 88, 1, d.bench.faceAngle, '°')}
        ${sliderHtml('bench.crestLength', '走向长度 L', 30, 140, 1, d.bench.crestLength, ' m')}
        ${sliderHtml('bench.benchWidth', '顶面宽度', 12, 40, 0.5, d.bench.benchWidth, ' m')}
        ${sliderHtml('bench.azimuth', '方位角（3D转向）', -60, 60, 1, d.bench.azimuth, '°')}
        <div class="form-row cols-2" style="grid-template-columns:118px 1fr">
          <label>自由面</label>
          <div class="check-row">
            <label class="chip-check ${d.bench.freeFaces.includes('front') ? 'on' : ''}"><input type="checkbox" data-array="bench.freeFaces" data-value="front" ${d.bench.freeFaces.includes('front') ? 'checked' : ''}>正面（主自由面）</label>
            <label class="chip-check ${d.bench.freeFaces.includes('right') ? 'on' : ''}"><input type="checkbox" data-array="bench.freeFaces" data-value="right" ${d.bench.freeFaces.includes('right') ? 'checked' : ''}>右侧端面</label>
            <label class="chip-check ${d.bench.freeFaces.includes('left') ? 'on' : ''}"><input type="checkbox" data-array="bench.freeFaces" data-value="left" ${d.bench.freeFaces.includes('left') ? 'checked' : ''}>左侧端面</label>
          </div>
        </div>
        <div id="benchWarnings"></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
        <div class="card">
          <h2>台阶剖面（沿推进方向 z）</h2>
          <canvas id="sectionCanvas" class="canvas-fill"></canvas>
        </div>
        <div class="card">
          <h2>俯视：台阶与孔网位置</h2>
          <canvas id="planCanvas" class="canvas-fill"></canvas>
        </div>
      </div>
    </div>`;

  const sec = root.querySelector<HTMLCanvasElement>('#sectionCanvas')!;
  const plan = root.querySelector<HTMLCanvasElement>('#planCanvas')!;
  const warnBox = root.querySelector<HTMLElement>('#benchWarnings')!;

  const refreshWarnings = () => {
    const cur = ctx.current();
    const built = buildHoles(cur.bench, cur.holes);
    const warns: string[] = [];
    const depth = cur.holes.frontBurden + (cur.holes.rows - 1) * cur.holes.rowSpacing + cur.holes.rowSpacing / 2;
    const width = cur.holes.cols * cur.holes.spacing;
    if (depth > cur.bench.benchWidth - 1) {
      warns.push(`孔网排深 ${depth.toFixed(1)}m 超过台阶顶面宽度 ${cur.bench.benchWidth}m，后排孔可能落在后缘外，请加大顶面宽度或减小排数/排距。`);
    }
    if (width > cur.bench.crestLength - 4) {
      warns.push(`孔网沿走向宽 ${width.toFixed(1)}m 接近/超过台阶走向长度 ${cur.bench.crestLength}m，两端安全余量不足。`);
    }
    const run = cur.bench.height / Math.tan((cur.bench.faceAngle * Math.PI) / 180);
    warns.push(`坡顶到坡趾水平投影 ${run.toFixed(1)}m；前排孔距坡顶线 ${cur.holes.frontBurden}m。`);
    warnBox.innerHTML = warns.map((w, i) => `<div class="warn-line ${i === warns.length - 1 ? 'ok-line' : ''}">⚠ ${w}</div>`).join('');
  };

  const redraw = () => {
    drawSection(sec, ctx.current());
    drawPlan(plan, ctx.current());
    refreshWarnings();
  };
  bindFields(root, ctx, redraw);
  const offAct = onAct(root, (act) => {
    if (act === 'go-holes') ctx.go('holes');
    if (act === 'reset-seeds') {
      ctx.toast('正在恢复四个内置测试台阶…');
      ctx.resetBuiltins();
    }
  });
  redraw();
  return () => offAct();
}
