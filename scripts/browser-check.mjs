// 浏览器端到端校验：启动本机 Chrome，遍历七个页面，跑 5 万岩块仿真，
// 采样 FPS，验证 IndexedDB 持久化与延时扫描，截图存 scripts/shots。
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const shotDir = join(root, 'scripts', 'shots');
mkdirSync(shotDir, { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = 'http://127.0.0.1:5180/';

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 180000,
  args: [
    '--no-first-run', '--no-default-browser-check',
    '--enable-unsafe-webgpu',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--window-size=1600,1000',
  ],
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
page.on('console', (msg) => {
  const text = `[console.${msg.type()}] ${msg.text()}`;
  logs.push(text);
  if (msg.type() === 'error' || msg.type() === 'warning') console.log(text);
});
page.on('pageerror', (err) => { logs.push('[pageerror] ' + err.stack); console.log('[pageerror]', err.message); });

const shot = async (name) => { await page.screenshot({ path: join(shotDir, name + '.png') }); console.log('shot:', name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $text = async (sel) => page.$eval(sel, (el) => el.textContent).catch(() => null);

try {
  await page.goto(URL + '#/sim', { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForSelector('.nav-item', { timeout: 30000 });
  await sleep(3500); // 等 WebGPU 初始化 + 50k 引擎生成
  const gpuSupported = await page.evaluate(() => !!navigator.gpu);
  const renderer = await $text('#sdRenderer');
  const loadingVisible = await page.evaluate(() => {
    const el = document.querySelector('#loading');
    return el ? getComputedStyle(el).display !== 'none' : false;
  });
  console.log('WebGPU API:', gpuSupported, '| renderer:', renderer, '| loading visible:', loadingVisible);
  await shot('01-sim-preview');

  // 开始 5 万岩块仿真并采样 FPS
  await page.click('[data-act="play"]');
  console.log('clicked play, waiting for completion…');
  const fpsSamples = [];
  let done = false;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const state = await $text('#hudState');
    const fpsTxt = await $text('#hudFps');
    const fly = await $text('#hudFly');
    const settle = await $text('#hudSettle');
    const fpsNum = Number((fpsTxt || '').replace(/[^0-9]/g, '')) || 0;
    if (i % 2 === 0) fpsSamples.push(fpsNum);
    if (i === 3) await shot('02-sim-running');
    if ((state || '').includes('仿真完成')) { done = true; console.log('完成于 ~' + (i + 1) + 's; settle=' + settle + ' fly=' + fly); break; }
  }
  console.log('done:', done, '| FPS 采样:', fpsSamples.join(','), '| min:', Math.min(...fpsSamples), 'avg:', Math.round(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length));
  await sleep(1500);
  await shot('03-sim-finished');

  // 分析页（同会话）
  await page.goto(URL + '#/analysis', { waitUntil: 'networkidle0' });
  await sleep(1200);
  const metricCount = await page.evaluate(() => document.querySelectorAll('.metric').length);
  const histPixels = await page.evaluate(() => {
    const c = document.querySelector('#histCanvas');
    if (!c) return 0;
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let nonBg = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] + d[i + 1] + d[i + 2] > 60) nonBg++; }
    return nonBg;
  });
  console.log('analysis metrics:', metricCount, 'hist non-bg pixels:', histPixels);
  await shot('04-analysis');

  // 刷新页面验证 IndexedDB 持久化结果
  await page.goto(URL + '#/analysis', { waitUntil: 'networkidle0' });
  await sleep(1500);
  const afterReloadMetrics = await page.evaluate(() => document.querySelectorAll('.metric .m-value').length);
  const hasVerdict = await page.evaluate(() => document.querySelectorAll('.verdict-list li').length);
  console.log('reload 后分析指标卡:', afterReloadMetrics, '结论条数:', hasVerdict);
  await shot('05-analysis-reloaded-idb');

  // 遍历其余页面
  for (const [hash, name] of [['bench', '06-bench'], ['lithology', '07-lithology'], ['holes', '08-holes'], ['network', '09-network']]) {
    await page.goto(URL + '#/' + hash, { waitUntil: 'networkidle0' });
    await sleep(900);
    await shot(name);
  }
  // 网络页改一个延时输入，验证自定义编辑不报错
  await page.goto(URL + '#/network', { waitUntil: 'networkidle0' });
  await sleep(800);
  await page.evaluate(() => {
    const inp = document.querySelector('[data-delay-id="0"]');
    inp.value = '60';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(500);
  const customPattern = await page.evaluate(() => {
    const sel = document.querySelector('#designSelect');
    return sel ? 'ok' : 'no-select';
  });
  console.log('delay edit ok:', customPattern);
  await shot('09b-network-custom');

  // 对比页：只跑 TB-01 1万对比 + 延时扫描（25k×8）
  await page.goto(URL + '#/compare', { waitUntil: 'networkidle0' });
  await sleep(1000);
  // 只勾选当前 TB-01
  await page.evaluate(() => {
    document.querySelectorAll('.cmp-check').forEach((cb) => { cb.checked = cb.value === 'tb-01'; cb.dispatchEvent(new Event('change', { bubbles: true })); });
    document.querySelector('#cmpCount').value = '10000';
  });
  await page.click('[data-act="run-compare"]');
  await page.waitForFunction(() => (document.querySelector('#cmpProgress .hint')?.textContent || '').includes('完成'), { timeout: 90000 });
  console.log('compare run finished');
  await sleep(800);
  await shot('10-compare');

  // 延时扫描（8 组 × 25k，headless 较慢，给足时间）
  await page.click('[data-act="run-sweep"]');
  console.log('sweep started…');
  await page.waitForFunction(() => (document.querySelector('#sweepProgress .hint')?.textContent || '').includes('完成'), { timeout: 240000 });
  await sleep(1200);
  const sweepRows = await page.evaluate(() => document.querySelectorAll('#sweepResults table tbody tr').length);
  const thumbs = await page.evaluate(() => document.querySelectorAll('#sweepThumbs canvas').length);
  console.log('sweep rows:', sweepRows, 'heat thumbs:', thumbs);
  await shot('11-compare-sweep');

  writeFileSync(join(shotDir, 'console-log.txt'), logs.join('\n'), 'utf8');
  const errors = logs.filter((l) => l.startsWith('[pageerror]') || l.includes('[console.error]'));
  console.log('\n==== 错误汇总 (' + errors.length + ') ====');
  console.log(errors.slice(0, 30).join('\n') || '无页面/控制台错误');
} catch (e) {
  console.error('BROWSER CHECK FAILED:', e);
  await page.screenshot({ path: join(shotDir, 'error.png') }).catch(() => {});
  writeFileSync(join(shotDir, 'console-log.txt'), logs.join('\n'), 'utf8');
  process.exitCode = 1;
} finally {
  await browser.close();
}
