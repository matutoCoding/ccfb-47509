// 最小 WebGPU 冒烟：清屏色 + 红三角 + 画布像素读回，用于定位黑屏根因
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MODE = process.argv[2] || 'headed';
const PORT = 5197;
const exe = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find((p) => existsSync(p));

const smokeHtml = `<!doctype html><html><head><meta charset="utf-8"><title>gpu-smoke</title></head>
<body style="margin:0;background:#222">
<canvas id="c" width="400" height="300" style="width:400px;height:300px;display:block"></canvas>
<pre id="out" style="color:#0f0;font:14px monospace;white-space:pre-wrap"></pre>
<script type="module">
const out = document.getElementById('out');
try {
  const c = document.getElementById('c');
  out.textContent = 'navigator.gpu=' + !!navigator.gpu + ' secure=' + window.isSecureContext;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  out.textContent += ' adapter=' + !!adapter;
  const info = await (adapter.requestAdapterInfo ? adapter.requestAdapterInfo() : adapter.info);
  out.textContent += ' info=' + JSON.stringify({ vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description });
  const device = await adapter.requestDevice();
  device.addEventListener?.('uncamerrored' in device ? 'uncapturederror' : 'uncapturederror', (e) => out.textContent += ' UNCAPTURED:' + e.error.message);
  const ctx = c.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const mod = device.createShaderModule({ code: \`
    @vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
      var p = array<vec2<f32>,3>(vec2<f32>(0.0,0.8), vec2<f32>(-0.8,-0.8), vec2<f32>(0.8,-0.8));
      return vec4<f32>(p[vi], 0.0, 1.0);
    }
    @fragment fn fs() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.2, 0.2, 1.0); }
  \` });
  const info2 = await mod.getCompilationInfo();
  const errs = info2.messages.filter(m => m.type === 'error');
  out.textContent += ' shaderErrs=' + errs.length;
  const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
  function frame() {
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), clearValue: { r: 0.1, g: 0.2, b: 0.3, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipe); pass.draw(3); pass.end();
    device.queue.submit([enc.finish()]);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  await new Promise(r => setTimeout(r, 1800));
  const url = c.toDataURL('image/png');
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const tc = document.createElement('canvas'); tc.width = img.width; tc.height = img.height;
  const x = tc.getContext('2d'); x.drawImage(img, 0, 0);
  const center = [...x.getImageData(200, 150, 1, 1).data];
  const corner = [...x.getImageData(8, 8, 1, 1).data];
  out.textContent += ' | readback center=' + center.join(',') + ' corner=' + corner.join(',') + ' urlLen=' + url.length;
  document.title = 'SMOKE_DONE';
} catch (e) {
  out.textContent += ' ERROR: ' + (e && e.message) + ' | ' + (e && e.stack);
  document.title = 'SMOKE_ERR';
}
</script></body></html>`;
writeFileSync(path.join(root, 'dist', 'gpu-smoke.html'), smokeHtml, 'utf8');

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1'], { cwd: root, shell: true, stdio: 'ignore' });
await new Promise((res) => {
  const t0 = Date.now();
  const iv = setInterval(async () => {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/gpu-smoke.html`); if (r.ok) { clearInterval(iv); res(null); } } catch { if (Date.now() - t0 > 30000) { clearInterval(iv); res(null); } }
  }, 300);
});

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: MODE === 'headless',
  defaultViewport: { width: 900, height: 700 },
  args: ['--no-sandbox', '--enable-unsafe-webgpu', '--disable-dev-shm-usage', '--window-size=900,700'],
});
const page = await browser.newPage();
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 500)));
await page.goto(`http://127.0.0.1:${PORT}/gpu-smoke.html`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.title.startsWith('SMOKE_'), { timeout: 30000 });
const result = await page.$eval('#out', (el) => el.textContent);
console.log(`\n=== smoke (${MODE}) ===\n${result}\n`);
await page.screenshot({ path: path.join(root, 'scripts', 'shots', `gpu-smoke-${MODE}.png`) });
await browser.close();
preview.kill();
setTimeout(() => process.exit(0), 800);
