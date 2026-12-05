// 深度诊断：在应用自己的 WebGPU 设备/画布上，停循环后手动跑一帧真实 render，
// 用 error scope 捕获校验错误并读回像素
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MODE = process.argv[2] || 'headed';
const PORT = 5196;
const exe = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find((p) => existsSync(p));

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], { cwd: root, shell: true, stdio: 'ignore' });
await new Promise((res) => {
  const t0 = Date.now();
  const iv = setInterval(async () => {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) { clearInterval(iv); res(null); } } catch { if (Date.now() - t0 > 30000) { clearInterval(iv); res(null); } }
  }, 300);
});

const browser = await puppeteer.launch({
  executablePath: exe, headless: MODE === 'headless', defaultViewport: { width: 1600, height: 1000 },
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--disable-dev-shm-usage', '--window-size=1600,1000'],
});
const page = await browser.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 400)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 600)));
await page.goto(`http://127.0.0.1:${PORT}/#/sim`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__blast?.view?.renderer?.backend === 'WebGPU', { timeout: 45000 });
await new Promise((r) => setTimeout(r, 2500));

const diag = await page.evaluate(async () => {
  const v = window.__blast.view;
  const r = v.renderer;
  const device = r.device;
  const uncaptured = [];
  device.addEventListener('uncapturederror', (e) => uncaptured.push(String(e.error && e.error.message)));
  v.dispose(); // 停掉 rAF 循环
  await new Promise((res) => setTimeout(res, 300));

  // 实验 A：应用真实渲染路径 + validation error scope
  device.pushErrorScope('validation');
  let renderThrew = null;
  try {
    v.fillInstances();
    r.render(v.buildScene());
  } catch (e) { renderThrew = String(e && e.stack || e); }
  const scopeErr = await device.popErrorScope();

  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  const c = document.querySelector('canvas.webgpu-canvas');
  const url = c.toDataURL('image/png');
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const tc = document.createElement('canvas'); tc.width = img.width; tc.height = img.height;
  const x = tc.getContext('2d'); x.drawImage(img, 0, 0);
  const sample = (px, py) => [...x.getImageData(px, py, 1, 1).data].slice(0, 3);
  const samples = {
    center: sample(img.width >> 1, img.height >> 1),
    cornerTL: sample(6, 6),
    terrainArea: sample(img.width >> 1, (img.height * 0.55) | 0),
  };

  // 实验 B：用同一 device/context 跑最小三角（排除画布/上下文问题）
  device.pushErrorScope('validation');
  let smokeErr = null;
  try {
    const mod = device.createShaderModule({ code: `
      @vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
        var p = array<vec2<f32>,3>(vec2<f32>(0.0,0.8), vec2<f32>(-0.8,-0.8), vec2<f32>(0.8,-0.8));
        return vec4<f32>(p[vi],0.0,1.0);
      }
      @fragment fn fs() -> @location(0) vec4<f32> { return vec4<f32>(0.2,1.0,0.3,1.0); }` });
    const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: r.format }] }, primitive: { topology: 'triangle-list' } });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: r.context.getCurrentTexture().createView(), clearValue: { r: 0.02, g: 0.03, b: 0.05, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipe); pass.draw(3); pass.end();
    device.queue.submit([enc.finish()]);
  } catch (e) { smokeErr = String(e && e.message || e); }
  const smokeScopeErr = await device.popErrorScope();
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  const url2 = c.toDataURL('image/png');
  const img2 = new Image();
  await new Promise((res, rej) => { img2.onload = res; img2.onerror = rej; img2.src = url2; });
  const tc2 = document.createElement('canvas'); tc2.width = img2.width; tc2.height = img2.height;
  const x2 = tc2.getContext('2d'); x2.drawImage(img2, 0, 0);
  const smokeSamples = {
    centerGreen: [...x2.getImageData(img2.width >> 1, (img2.height * 0.35) | 0, 1, 1).data].slice(0, 3),
    cornerClear: [...x2.getImageData(6, 6, 1, 1).data].slice(0, 3),
  };
  return { renderThrew, scopeErr: scopeErr ? scopeErr.message : null, uncaptured, smokeErr, smokeScopeErr: smokeScopeErr ? smokeScopeErr.message : null, samples, smokeSamples, canvas: [c.width, c.height], url, url2 };
});
console.log('DIAG2:', JSON.stringify({ ...diag, url: `[${diag.url.length} chars]`, url2: `[${diag.url2.length} chars]` }, null, 2));
writeFileSync(path.join(root, 'scripts', 'shots', 'debug2-appframe.png'), Buffer.from(diag.url.split(',')[1], 'base64'));
writeFileSync(path.join(root, 'scripts', 'shots', 'debug2-smoke.png'), Buffer.from(diag.url2.split(',')[1], 'base64'));
await browser.close();
preview.kill();
setTimeout(() => process.exit(0), 800);
