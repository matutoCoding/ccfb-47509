// WebGPU 画布诊断：有头/无头两种模式下读取画布内容与元素截图
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shotDir = path.join(root, 'scripts', 'shots');
mkdirSync(shotDir, { recursive: true });
const MODE = process.argv[2] || 'headed';
const PORT = 5198;
const BASE = `http://127.0.0.1:${PORT}`;
const exe = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find((p) => existsSync(p));

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], { cwd: root, shell: true, stdio: 'ignore' });
await new Promise((res) => {
  const t0 = Date.now();
  const iv = setInterval(async () => {
    try { const r = await fetch(BASE + '/'); if (r.ok) { clearInterval(iv); res(null); } } catch { if (Date.now() - t0 > 30000) { clearInterval(iv); res(null); } }
  }, 300);
});

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: MODE === 'headless',
  defaultViewport: { width: 1600, height: 1000 },
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--disable-dev-shm-usage', '--window-size=1600,1000'],
});
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 500)));

await page.goto(`${BASE}/#/sim`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__blast?.view?.renderer?.backend === 'WebGPU', { timeout: 45000 });
console.log('view ready, mode=', MODE);
await new Promise((r) => setTimeout(r, 5000)); // 让仿真跑几秒

const diag = await page.evaluate(async () => {
  const c = document.querySelector('canvas.webgpu-canvas');
  const v = window.__blast.view;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const url = c.toDataURL('image/png');
  // 采样读回 PNG 中心像素（通过 Image 解码）
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const tc = document.createElement('canvas'); tc.width = img.width; tc.height = img.height;
  const tctx = tc.getContext('2d'); tctx.drawImage(img, 0, 0);
  const pts = [[img.width >> 1, img.height >> 1], [img.width / 4 | 0, img.height / 3 | 0], [img.width >> 1, (img.height * 0.7) | 0]]
    .map(([x, y]) => { const d = tctx.getImageData(x, y, 1, 1).data; return [x, y, d[0], d[1], d[2]]; });
  return { canvasW: c.width, canvasH: c.height, clientW: c.clientWidth, clientH: c.clientHeight, urlLen: url.length, pts, stats: v.getStats() };
});
console.log('画布诊断:', JSON.stringify(diag, null, 1));

const dataUrl = await page.evaluate(() => document.querySelector('canvas.webgpu-canvas').toDataURL('image/png'));
writeFileSync(path.join(shotDir, `diag-readback-${MODE}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
await page.screenshot({ path: path.join(shotDir, `diag-page-${MODE}.png`) });
const canvasEl = await page.$('canvas.webgpu-canvas');
await canvasEl.screenshot({ path: path.join(shotDir, `diag-canvas-${MODE}.png`) });
console.log('已保存 diag-*-' + MODE + '.png');

await browser.close();
preview.kill();
setTimeout(() => process.exit(0), 1000);
