// Makes the PNG app icons from the SVGs (dev only; uses playwright-core and Edge like the browser tests).
//   node tools/make-icons.js
const path = require('path');
const { chromium } = require('playwright-core');
const root = path.join(__dirname, '..');
const jobs = [
  ['icons/icon.svg', 'icons/icon-32.png', 32], ['icons/icon.svg', 'icons/icon-192.png', 192], ['icons/icon.svg', 'icons/icon-512.png', 512],
  ['tools/icon-square.svg', 'icons/icon-180.png', 180], ['tools/icon-maskable.svg', 'icons/icon-maskable-512.png', 512],
];
(async () => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  for (const [src, out, size] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const svg = require('fs').readFileSync(path.join(root, src), 'utf8');
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="' + size + '" height="' + size + '" style="display:block" ')}</body></html>`);
    await page.screenshot({ path: path.join(root, out), omitBackground: true });
    await page.close();
    console.log(out, size);
  }
  await browser.close();
})();
