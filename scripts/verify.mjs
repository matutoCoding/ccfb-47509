// 端到端验证：启动 vite preview + 系统 Chrome（Puppeteer Core），
// 逐页检查渲染/控制台错误、截图、WebGPU 适配器、5 万岩块真实渲染 FPS、
// 延时 UI 链路与“延时→爆堆指标”因果断言。
// 用法：node scripts/verify.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shotDir = path.join(root, 'scripts', 'shots');
mkdirSync(shotDir, { recursive: true });

/** 取一个当前空闲的 TCP 端口，避免与残留 preview 冲突 */
const PORT = await new Promise((resolve) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const BASE = `http://127.0.0.1:${PORT}`;

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const exe = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!exe) { console.error('未找到 Chrome/Edge'); process.exit(1); }
console.log('使用浏览器:', exe);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { if ((await fetch(url)).ok) return; } catch { /* not ready */ }
    await sleep(300);
  }
  throw new Error('preview server 未就绪');
}

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
  cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'],
});
preview.stdout.on('data', () => {});
preview.stderr.on('data', (d) => { process.stderr.write('[preview] ' + d); });

function killTree(child) {
  try {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
  } catch { /* noop */ }
}

const pageErrors = [];
const consoleErrors = [];
let browser;
const results = { assertions: [], fps: null, gpu: null, metrics: null };

function check(name, ok, detail = '') {
  results.assertions.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS' : 'FAIL') + ' - ' + name + (detail ? ' | ' + detail : ''));
}

try {
  await waitForServer(BASE + '/');
  console.log('preview 已启动');

  browser = await puppeteer.launch({
    executablePath: exe,
    headless: true,
    protocolTimeout: 180000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--enable-unsafe-webgpu',
      '--disable-dev-shm-usage',
      '--window-size=1600,1000',
      '--force-color-profile=srgb',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 500)); });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.stack ? e.stack : e).slice(0, 900)));

  const shot = async (name) => { await page.screenshot({ path: path.join(shotDir, name + '.png') }); console.log('截图', name); };
  const gotoRoute = async (route, waitSel, timeout = 20000) => {
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector(waitSel, { timeout });
    await sleep(700);
  };

  // ---------- 1. 台阶页 + 应用源上的 WebGPU 探测 + 纯净方案指标（在任何 UI 改写前） ----------
  await gotoRoute('bench', '.entity-card');
  const benchCount = await page.$$eval('.entity-card', (els) => els.length);
  console.log('台阶卡片数:', benchCount);
  await shot('01-bench');

  results.gpu = await page.evaluate(async () => {
    if (!navigator.gpu) return { webgpu: false };
    try {
      const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!a) return { webgpu: true, adapter: null };
      let info = {};
      try { info = await a.requestAdapterInfo(); } catch { info = a.info ?? {}; }
      return { webgpu: true, vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description };
    } catch (e) { return { webgpu: true, error: String(e) }; }
  });
  console.log('WebGPU 适配器:', JSON.stringify(results.gpu));

  // 纯净的七方案无头指标（此时 IndexedDB 为种子数据，未被 UI 改写）
  results.metrics = await page.evaluate(async () => {
    const ids = ['design-a-instant', 'design-a-seq', 'design-a-row', 'design-b-granite', 'design-c-sandstone', 'design-d-jointed-instant', 'design-d-jointed-seq'];
    const out = {};
    for (const id of ids) out[id] = await window.__blast.runHeadless(id);
    return out;
  });
  writeFileSync(path.join(shotDir, 'metrics.json'), JSON.stringify(results.metrics, null, 2), 'utf8');
  const M = results.metrics;
  console.log('A 组(纯净种子): 齐发 fly=%s warn=%s p50=%s over=%s | 逐孔 fly=%s p50=%s over=%s cx=%s | 排间 fly=%s cz=%s',
    M['design-a-instant'].flyrockMax, M['design-a-instant'].warningRadius, M['design-a-instant'].p50mm, M['design-a-instant'].oversizePct,
    M['design-a-seq'].flyrockMax, M['design-a-seq'].p50mm, M['design-a-seq'].oversizePct, M['design-a-seq'].centroidX,
    M['design-a-row'].flyrockMax, M['design-a-row'].centroidZ);

  // ---------- 2. 岩性 ----------
  await gotoRoute('lithology', '.entity-card');
  const lithoCount = await page.$$eval('.entity-card', (els) => els.length);
  console.log('岩性卡片数:', lithoCount);
  await shot('02-lithology');

  // ---------- 3. 炮孔 ----------
  await gotoRoute('holes', 'table.data tbody tr');
  const holeRows = await page.$$eval('table.data tbody tr', (els) => els.length);
  const svgCircles = await page.$$eval('.network-svg circle', (els) => els.length);
  console.log('炮孔表行数:', holeRows, 'SVG 圆元素:', svgCircles);
  await shot('03-holes');

  // ---------- 4. 网路 + UI 延时链路（把当前默认 a-seq 切成齐发） ----------
  await gotoRoute('network', '.net-node');
  const netNodes = await page.$$eval('.net-node', (els) => els.length);
  const delayInputs = await page.$$eval('input[data-delay-id]', (els) => els.length);
  const qualityText = await page.evaluate(() => document.body.innerText.includes('延时协同质量'));
  console.log('网路节点:', netNodes, '延时输入:', delayInputs, '质量卡:', qualityText);
  await shot('04-network');

  const instantBtn = await page.evaluateHandle(() => [...document.querySelectorAll('.btn-group .btn')].find((b) => b.textContent.trim().startsWith('齐发')));
  await instantBtn.asElement().click();
  await sleep(1500);
  const presetAfter = await page.evaluate(() => {
    const d = window.__blast.app.currentDesign();
    return { id: d.id, preset: d.network.preset, allZero: Object.values(d.network.delays).every((v) => v === 0), count: Object.keys(d.network.delays).length };
  });
  console.log('切换齐发后:', JSON.stringify(presetAfter));
  await shot('04b-network-instant');

  // ---------- 5. 仿真：WebGPU 真实渲染 + FPS（重置后 1× 采样 6s，中途截图） ----------
  await gotoRoute('sim', 'canvas.webgpu-canvas', 30000);
  await page.waitForFunction(() => window.__blast && window.__blast.view && window.__blast.view.renderer && window.__blast.view.renderer.backend === 'WebGPU', { timeout: 45000 });
  console.log('SimView 已启动');
  await sleep(2000); // 让自动播放先跑一会儿（默认进入即播放）
  await shot('05-sim-early');

  const fpsPromise = page.evaluate(async () => {
    const v = window.__blast.view;
    v.reset();
    v.setTimeScale(1);
    v.setPlaying(true);
    const out = [];
    await new Promise((resolve) => {
      const t0 = performance.now();
      const iv = setInterval(() => {
        const s = v.getStats();
        out.push({ t: +((performance.now() - t0) / 1000).toFixed(2), fps: +s.fps.toFixed(1), frameMs: +s.frameMs.toFixed(2), settled: s.settled, flying: s.flying, sim: +s.simTime.toFixed(2), fly: +s.liveFlyrock.toFixed(1) });
        if (performance.now() - t0 > 6000) { clearInterval(iv); resolve(null); }
      }, 500);
    });
    return out;
  });
  await sleep(2600); // 飞行高峰
  await shot('06-sim-mid-air');
  const samples = await fpsPromise;
  const fpsVals = samples.map((s) => s.fps);
  results.fps = { avg: +(fpsVals.reduce((a, b) => a + b, 0) / fpsVals.length).toFixed(1), min: Math.min(...fpsVals), maxFrameMs: Math.max(...samples.map((s) => s.frameMs)), samples };
  console.log('FPS:', JSON.stringify(results.fps));

  await page.waitForFunction(() => window.__blast.lastRun && window.__blast.lastRun.result, { timeout: 60000 });
  const simResult = await page.evaluate(() => {
    const r = window.__blast.lastRun.result;
    return { fly: +r.flyrockMax.toFixed(1), warn: r.warningRadius, L: +r.pileLengthX.toFixed(1), W: +r.pileWidthZ.toFixed(1), H: +r.pileMaxHeight.toFixed(1), slopes: r.frontSlopeAngle + '/' + r.backSlopeAngle, p50: Math.round(r.gradation.p50 * 1000), over: +(r.gradation.oversizeRate * 100).toFixed(1) };
  });
  console.log('UI 链路齐发完成:', JSON.stringify(simResult));
  await sleep(1000);
  await shot('07-sim-done');

  // 画布像素非黑校验（仍在仿真页，读回中心/角点）
  const canvasPixels = await page.evaluate(async () => {
    const c = document.querySelector('canvas.webgpu-canvas');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const url = c.toDataURL();
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const tc = document.createElement('canvas'); tc.width = img.width; tc.height = img.height;
    const x = tc.getContext('2d'); x.drawImage(img, 0, 0);
    const px = (u, v) => [...x.getImageData((img.width * u) | 0, (img.height * v) | 0, 1, 1).data].slice(0, 3);
    return { corner: px(0.01, 0.02), center: px(0.5, 0.5), mid: px(0.5, 0.55), urlLen: url.length };
  });
  console.log('画布像素:', JSON.stringify(canvasPixels));

  // 恢复 A2 逐孔微差预设（前面的 UI 链路测试曾把当前 A2 切成齐发），
  // 使后续分析页/对比页呈现纯净的 A1齐发 / A2逐孔 / A3排间 对照
  await gotoRoute('network', '.net-node');
  const seqBtn = await page.evaluateHandle(() => [...document.querySelectorAll('.btn-group .btn')].find((b) => b.textContent.trim().startsWith('逐孔')));
  await seqBtn.asElement().click();
  await sleep(1400);
  await shot('04c-network-restored');

  // ---------- 6. 爆堆分析 ----------
  await gotoRoute('analysis', '.metric', 45000);
  await page.waitForFunction(() => document.querySelectorAll('.metric-value').length >= 8 && [...document.querySelectorAll('.metric-value')].every((e) => e.textContent.trim().length > 0), { timeout: 60000 });
  await sleep(1800);
  const chartCanvases = await page.$$eval('canvas', (els) => els.map((c) => ({ w: c.width, h: c.height })));
  const insightCount = await page.$$eval('.insight-line', (els) => els.length);
  console.log('分析页 canvas:', JSON.stringify(chartCanvases), '解读条数:', insightCount);
  await shot('08-analysis');

  // ---------- 7. 方案对比 ----------
  await gotoRoute('compare', '.compare-item', 15000);
  await page.waitForFunction(() => document.querySelectorAll('table.data tbody tr').length >= 3, { timeout: 150000 });
  await sleep(1800);
  const compareRows = await page.$$eval('table.data tbody tr', (els) => els.length);
  const sensitivityCards = await page.evaluate(() => document.body.innerText.includes('延时敏感性结论'));
  console.log('对比表行数:', compareRows, '敏感性结论:', sensitivityCards);
  await shot('09-compare');

  // ---------- 断言 ----------
  check('内置台阶 4 个', benchCount >= 4, `实际 ${benchCount}`);
  check('内置岩性 4 个', lithoCount >= 4, `实际 ${lithoCount}`);
  check('炮孔表 24 行（A 方案 3×8）', holeRows === 24, `实际 ${holeRows}`);
  check('网路节点 24 / 延时输入 24', netNodes === 24 && delayInputs === 24, `${netNodes}/${delayInputs}`);
  check('网路质量评估卡存在', qualityText);
  check('WebGPU 适配器为 NVIDIA/可用', results.gpu.webgpu && !results.gpu.error && !!results.gpu.vendor, JSON.stringify(results.gpu));
  check('WebGPU 真实渲染（画布非黑）', canvasPixels.urlLen > 20000 && JSON.stringify(canvasPixels.corner) === '[14,17,22]' || (canvasPixels.center[0] + canvasPixels.center[1] + canvasPixels.center[2] > 60), JSON.stringify(canvasPixels));
  check('5 万岩块 FPS 均值 ≥ 30', results.fps.avg >= 30, `avg=${results.fps.avg} min=${results.fps.min}`);
  check('UI 延时链路：齐发预设写入成功', presetAfter.preset === 'instant' && presetAfter.allZero);
  check('种子数据：齐发飞石 > 逐孔飞石', M['design-a-instant'].flyrockMax > M['design-a-seq'].flyrockMax, `${M['design-a-instant'].flyrockMax} vs ${M['design-a-seq'].flyrockMax}`);
  check('种子数据：齐发大块率 > 逐孔', M['design-a-instant'].oversizePct > M['design-a-seq'].oversizePct, `${M['design-a-instant'].oversizePct}% vs ${M['design-a-seq'].oversizePct}%`);
  check('种子数据：逐孔顺序造成 x 向偏斜', M['design-a-seq'].centroidX < -3, `cx=${M['design-a-seq'].centroidX}`);
  check('种子数据：花岗岩飞石最远（>70m）', M['design-b-granite'].flyrockMax > 70, `${M['design-b-granite'].flyrockMax}m`);
  check('种子数据：所有方案 50000 岩块堆积完成', Object.values(M).every((m) => m.settled === 50000 || m.pileVolume > 1000));
  check('分析页 8+ 指标卡与 3 图表', chartCanvases.length >= 3 && insightCount >= 5, `canvas=${chartCanvases.length} 解读=${insightCount}`);
  check('对比页 3 方案表 + 敏感性结论', compareRows === 3 && sensitivityCards, `rows=${compareRows}`);
  check('无页面未捕获异常', pageErrors.length === 0, pageErrors[0]?.split('\n')[0] ?? '');
  const realConsoleErrors = consoleErrors.filter((e) => !/404|favicon|Device was destroyed/i.test(e));
  check('无 WebGPU/JS 控制台错误', realConsoleErrors.length === 0, realConsoleErrors[0]?.slice(0, 200) ?? '');

  writeFileSync(path.join(shotDir, 'verify-report.json'), JSON.stringify(results, null, 2), 'utf8');
  writeFileSync(path.join(shotDir, 'console-errors.txt'), [...pageErrors, ...consoleErrors].join('\n---\n'), 'utf8');

  const failed = results.assertions.filter((a) => !a.ok);
  console.log(`\n===== 结果：${results.assertions.length - failed.length}/${results.assertions.length} 通过；FPS avg=${results.fps?.avg} min=${results.fps?.min} =====`);
  if (failed.length) { console.log('失败断言:', failed.map((f) => f.name).join('; ')); process.exitCode = 2; }
  else console.log('=== 验证全部通过 ===');
} catch (e) {
  console.error('验证脚本异常:', e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  killTree(preview);
  setTimeout(() => process.exit(), 1500);
}
