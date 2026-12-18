// UI-ROADMAP stage 1: the shared design tokens are in place and keep their promises:
// muted text is readable on every panel colour, keyboard focus shows a ring (also where a rule once set
// outline: none), corners follow the scale, and reduced motion turns transitions off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./setup');

let env, ctx, page;
test.before(async () => {
  env = await start();
  ({ ctx, page } = await env.openPlayer({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' }));
});
test.after(async () => { if (ctx) await ctx.close(); if (env) await env.stop(); });

test('tokens, contrast, corners, focus ring and reduced motion', async () => {
  const r = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const v = n => css.getPropertyValue(n).trim();
    const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16) / 255).map(x => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const muted = v('--text-muted');
    return {
      tokens: ['--r', '--r-lg', '--r-pill', '--sp-2', '--ic-md', '--t', '--focus', '--fav', '--rec', '--ok', '--caution'].filter(n => !v(n)),
      worst: Math.min(...['--bg-void', '--bg-deep', '--bg-surface', '--bg-raised', '--bg-hover'].map(n => ratio(muted, v(n)))),
    };
  });
  assert.deepEqual(r.tokens, [], 'every token is defined');
  assert.ok(r.worst >= 4.5, `muted text contrast ${r.worst.toFixed(2)} ≥ 4.5 on every panel`);

  // corners: buttons 8 px, pop-ups 12 px
  await page.evaluate(() => openSettings('tv'));
  const radii = await page.evaluate(() => {
    const b = document.querySelector('.set-btn'); return b ? getComputedStyle(b).borderTopLeftRadius : null;
  });
  assert.equal(radii, '8px');
  await page.evaluate(() => closeSettings());
  await page.evaluate(() => toggleAcctMenu(true));
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.acct-menu')).borderTopLeftRadius), '12px');

  // focus: the account menu's buttons once set outline: none on focus; keyboard focus now shows the ring
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const ring = await page.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return { tag: a.tagName, style: s.outlineStyle, width: s.outlineWidth }; });
  assert.equal(ring.style, 'solid', `focused ${ring.tag} shows a ring`);
  assert.ok(parseFloat(ring.width) >= 2, `ring ${ring.width} (2 px, scaled by the text-size zoom)`);
  await page.evaluate(() => toggleAcctMenu(false));

  // reduced motion: transitions are effectively off
  const dur = await page.evaluate(() => getComputedStyle(document.querySelector('.channel-item')).transitionDuration);
  assert.ok(dur.split(',').every(d => parseFloat(d) < 0.01), `transition ${dur}`);
});
