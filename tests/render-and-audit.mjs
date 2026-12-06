#!/usr/bin/env node
/**
 * Renders all 5 PNG deliverables in dist/ via Chrome DevTools Protocol (CDP)
 * and verifies live browser geometry (including scrollWidth === 390 across all tabs,
 * modal drawer inert focus locking, and zero overflow on 1600x1200 slides).
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function waitForDevTools(debugPort, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (res.ok) return await res.json();
    } catch (_) {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for Chrome CDP endpoint');
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function openPageAndWait(client, url) {
  const loaded = new Promise((resolve) => {
    const handler = () => resolve();
    client.on('Page.loadEventFired', handler);
  });
  await client.send('Page.navigate', { url });
  await loaded;
  await client.evaluate(`
    (async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const imgs = Array.from(document.images);
      await Promise.all(imgs.map((img) => img.complete ? Promise.resolve() : new Promise((r) => {
        img.addEventListener('load', r, { once: true });
        img.addEventListener('error', r, { once: true });
      })));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()
  `);
}

async function run() {
  const { server, port } = await startStaticServer();
  const debugPort = 9222 + Math.floor(Math.random() * 500);
  const userDataDir = path.join('/tmp', `hk-cdp-${Date.now()}`);

  const chrome = spawn(CHROME_PATH, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const errors = [];

  try {
    await waitForDevTools(debugPort);
    const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('No Chrome page target found');

    const client = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await client.send('Page.enable');
    await client.send('Runtime.enable');
    client.on('Runtime.exceptionThrown', (params) => {
      errors.push(params.exceptionDetails?.text || 'Uncaught exception');
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const distDir = path.join(ROOT, 'dist');
    fs.mkdirSync(distDir, { recursive: true });

    // 1. Render 3 slides at exact 1600x1200
    for (const n of [1, 2, 3]) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: 1600,
        height: 1200,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await openPageAndWait(client, `${baseUrl}/slides/slide-${n}.html`);
      const dims = await client.evaluate(`({
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        canvasScrollHeight: document.querySelector('.canvas')?.scrollHeight || 0
      })`);
      console.log(`Slide ${n} geometry:`, dims);
      if (dims.scrollWidth !== 1600 || dims.scrollHeight !== 1200) {
        throw new Error(`Slide ${n} overflow detected: ${JSON.stringify(dims)}`);
      }
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(distDir, `slide-${n}.png`), Buffer.from(data, 'base64'));
      console.log(`Saved dist/slide-${n}.png`);
    }

    // 2. Render preview at 1440x900
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await openPageAndWait(client, `${baseUrl}/preview/index.html`);
    const desktopDims = await client.evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    })`);
    console.log('Preview 1440 geometry:', desktopDims);
    if (desktopDims.scrollWidth !== 1440) {
      throw new Error(`Preview 1440 overflow: ${JSON.stringify(desktopDims)}`);
    }
    {
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(distDir, 'preview-1440.png'), Buffer.from(data, 'base64'));
      console.log('Saved dist/preview-1440.png');
    }

    // 3. Render preview at 390x844 mobile (deviceScaleFactor: 2, mobile: true) & verify ALL tabs
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await openPageAndWait(client, `${baseUrl}/preview/index.html`);

    const mobStorefront = await client.evaluate(`({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    })`);
    console.log('Preview 390 Storefront tab:', mobStorefront);
    if (mobStorefront.scrollWidth !== 390) {
      throw new Error(`390px Storefront overflow: ${JSON.stringify(mobStorefront)}`);
    }

    // Capture clean 390x844 screenshot of Storefront tab
    {
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(distDir, 'preview-390.png'), Buffer.from(data, 'base64'));
      console.log('Saved dist/preview-390.png');
    }

    // Test interactive bundle add -> AJAX cart drawer -> inert lock -> qty stepper focus preservation -> >=44px targets -> close
    const drawerCheck = await client.evaluate(`
      (async () => {
        document.querySelector('[data-glaze="Speckled Clay"]').click();
        document.querySelector('[data-tier-id="host"]').click();
        const priceAfterTier = document.getElementById('pdp-price').textContent;
        document.getElementById('add-to-bag-btn').click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const drawerOpen = !document.getElementById('cart-drawer').hidden;
        const shellInert = document.querySelector('[data-page-shell]').inert === true;
        const scrollLocked = document.documentElement.style.overflow === 'hidden';
        const incBtn = document.querySelector('[data-qty-delta="1"]');
        const remBtn = document.querySelector('.drawer__remove');
        const stepperMinH = incBtn ? Math.round(incBtn.getBoundingClientRect().height) : 0;
        const removeMinH = remBtn ? Math.round(remBtn.getBoundingClientRect().height) : 0;
        incBtn.focus();
        incBtn.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const focusPreservedInDrawer =
          document.getElementById('cart-drawer').contains(document.activeElement) &&
          document.activeElement.getAttribute('data-qty-delta') === '1';
        const countAfterInc = document.getElementById('header-bag-count').textContent;
        const drawerScrollW = document.documentElement.scrollWidth;
        document.querySelector('[data-close-drawer]').click();
        const closedInert = document.querySelector('[data-page-shell]').inert === false;
        const scrollRestored = document.documentElement.style.overflow !== 'hidden';
        return {
          priceAfterTier,
          drawerOpen,
          shellInert,
          scrollLocked,
          stepperMinH,
          removeMinH,
          focusPreservedInDrawer,
          countAfterInc,
          drawerScrollW,
          closedInert,
          scrollRestored,
        };
      })()
    `);
    console.log('Interactive Bundle + Cart Drawer test (390px):', drawerCheck);
    if (
      drawerCheck.priceAfterTier !== '$207' ||
      !drawerCheck.drawerOpen ||
      !drawerCheck.shellInert ||
      !drawerCheck.scrollLocked ||
      drawerCheck.stepperMinH < 44 ||
      drawerCheck.removeMinH < 44 ||
      !drawerCheck.focusPreservedInDrawer ||
      drawerCheck.countAfterInc !== '2' ||
      drawerCheck.drawerScrollW !== 390 ||
      !drawerCheck.closedInert ||
      !drawerCheck.scrollRestored
    ) {
      throw new Error(`Interactive drawer check failed: ${JSON.stringify(drawerCheck)}`);
    }

    // Switch to Teardown tab and check scrollWidth === 390 across all diff tabs
    const teardownChecks = await client.evaluate(`
      (async () => {
        document.getElementById('tab-teardown').click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const wLiquid = document.documentElement.scrollWidth;
        document.querySelector('[data-diff-key="js"]').click();
        const wJs = document.documentElement.scrollWidth;
        document.querySelector('[data-diff-key="preload"]').click();
        const wPreload = document.documentElement.scrollWidth;
        return { wLiquid, wJs, wPreload };
      })()
    `);
    console.log('Preview 390 Teardown tab across all diffs:', teardownChecks);
    if (
      teardownChecks.wLiquid !== 390 ||
      teardownChecks.wJs !== 390 ||
      teardownChecks.wPreload !== 390
    ) {
      throw new Error(`390px Teardown overflow: ${JSON.stringify(teardownChecks)}`);
    }

    if (errors.length > 0) {
      throw new Error(`Browser console exceptions: ${errors.join('; ')}`);
    }

    client.close();
    console.log('\nALL CDP RENDERS & 390px GEOMETRY CHECKS PASSED.');
  } finally {
    chrome.kill('SIGTERM');
    server.close();
    await new Promise((r) => setTimeout(r, 200));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_) {
      // ignore temp profile cleanup race
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
