// 探测本机 Chrome 在不同启动参数下的 WebGPU 可用性，并实际加载应用验证渲染器
import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = 'http://127.0.0.1:5180/#/sim';

async function tryConfig(name, { headless, args }) {
  console.log(`\n===== config ${name} (headless=${headless}) =====`);
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless, protocolTimeout: 120000,
    args: ['--no-first-run', '--no-default-browser-check', ...args],
    defaultViewport: { width: 1600, height: 1000, deviceScaleFactor: 1 },
  });
  const page = await browser.newPage();
  const msgs = [];
  page.on('console', (m) => msgs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => msgs.push('[pageerror] ' + e.message));
  try {
    const probe = await page.evaluate(async () => {
      if (!navigator.gpu) return { gpu: false };
      try {
        const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!a) return { gpu: true, adapter: null };
        const d = await a.requestDevice();
        let info = null;
        try { info = a.info ? { vendor: a.info.vendor, arch: a.info.architecture, device: a.info.device } : null; } catch {}
        return { gpu: true, adapter: true, info, device: !!d };
      } catch (e) { return { gpu: true, error: String(e) }; }
    });
    console.log('WebGPU probe:', JSON.stringify(probe));
    await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
    await new Promise((r) => setTimeout(r, 6000));
    const renderer = await page.$eval('#sdRenderer', (el) => el.textContent).catch(() => 'n/a');
    const loading = await page.evaluate(() => { const el = document.querySelector('#loading'); return el ? getComputedStyle(el).display : 'none'; });
    const fps = await page.$eval('#hudFps', (el) => el.textContent).catch(() => 'n/a');
    console.log('app renderer:', renderer, '| loading:', loading, '| hud fps:', fps);
    const webgpuErrs = msgs.filter((m) => /WebGPU|WGSL|Shader|GPU|adapter|Validation/i.test(m));
    console.log('GPU 相关日志:\n' + (webgpuErrs.slice(0, 25).join('\n') || '(无)'));
    await page.screenshot({ path: `scripts/shots/webgpu-probe-${name}.png` });
  } catch (e) {
    console.log('config failed:', e.message);
  } finally {
    await browser.close();
  }
}

await tryConfig('headless-min', { headless: true, args: ['--enable-unsafe-webgpu'] });
await tryConfig('headful-real', { headless: false, args: ['--enable-unsafe-webgpu'] });
