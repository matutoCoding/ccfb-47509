// 最终视觉复核：WebGPU 仿真完成态（完整地形）+ 台阶/网路页标注修复
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const shotDir = join(root, 'scripts', 'shots');
mkdirSync(shotDir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true, protocolTimeout: 120000,
  args: ['--no-first-run', '--no-default-browser-check', '--enable-unsafe-webgpu',
    '--disable-background-timer-throttling', '--window-size=1600,1000'],
  defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto('http://127.0.0.1:5180/#/sim', { waitUntil: 'networkidle0' });
await sleep(4000);
console.log('renderer:', await page.$eval('#sdRenderer', (el) => el.textContent));
await page.click('[data-act="play"]');
for (let i = 0; i < 60; i++) {
  await sleep(1000);
  const st = await page.$eval('#hudState', (el) => el.textContent).catch(() => '');
  if (st.includes('仿真完成')) { console.log('finished at', i + 1, 's'); break; }
}
await sleep(1500);
await page.screenshot({ path: join(shotDir, 'final-sim.png') });

await page.goto('http://127.0.0.1:5180/#/bench', { waitUntil: 'networkidle0' });
await sleep(1200);
await page.screenshot({ path: join(shotDir, 'final-bench.png') });

await page.goto('http://127.0.0.1:5180/#/network', { waitUntil: 'networkidle0' });
await sleep(1200);
await page.screenshot({ path: join(shotDir, 'final-network.png') });

console.log('errors:', errs.length ? errs.join('\n') : 'none');
await browser.close();
