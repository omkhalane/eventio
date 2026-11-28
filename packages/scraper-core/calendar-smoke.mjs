import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:5173';
const server = spawn('pnpm', ['--filter', '@eventio/web', 'dev', '--host', '127.0.0.1'], { cwd: new URL('../../', import.meta.url), stdio: 'inherit' });
let browser;
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(origin).then(r => r.ok).catch(() => false)) break;
    if (i === 59) throw new Error('Vite server did not start');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  browser = await chromium.launch({ headless: true });
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    const context = await browser.newContext({viewport, colorScheme: 'light'});
    const page = await context.newPage();
    console.log('Testing viewport', viewport.width, viewport.height);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://raw.githubusercontent.com/**', route => route.fulfill({status: 404, body: '', headers: {'access-control-allow-origin':'*'}}));
    await page.route('**/api/v1/events?*', route => {
      const day = new Date(); day.setHours(12, 0, 0, 0);
      return route.fulfill({json:{data:[{id:'smoke-event',slug:'smoke-event',title:'Calendar smoke contest',platform:'codeforces',category:'Competitive Programming',startDate:day.toISOString(),endDate:new Date(day.getTime()+3600000).toISOString(),tags:[],mode:'online',sourceUrl:'https://codeforces.com',url:'https://codeforces.com',is_online:true,is_free:true}],pagination:{total:1,hasNext:false}}, headers:{'access-control-allow-origin':'*'}});
    });
    await page.goto(origin + '/calendar');
    await page.getByRole('status').getByText('1 events available across all dates').waitFor();
    await page.locator('[data-main-calendar]').getByText('Calendar smoke contest', {exact:true}).first().waitFor();
    if (viewport.width < 768) await page.getByRole('button', {name:'Open menu'}).click();
    await page.getByRole('button', {name:'Settings',exact:true}).click();
    const settings = page.getByRole('dialog', {name:'Settings'});
    await settings.waitFor();
    await settings.getByRole('button', {name:'dark',exact:true}).click();
    assert.equal(await page.locator('html').evaluate(el => el.classList.contains('dark')), true);
    const dark = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
    await settings.getByRole('button', {name:'light',exact:true}).click();
    const light = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.notEqual(dark, light);
    await settings.getByRole('button', {name:'list',exact:true}).click();
    await settings.getByRole('button', {name:'Close settings'}).last().click();
    await page.locator('[data-main-calendar]').getByText('Calendar smoke contest', {exact:true}).first().waitFor();
    await page.reload();
    await page.getByRole('button', {name:'List',exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'List',exact:true}).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Calendar smoke test passed on desktop and mobile.');
} finally {
  await browser?.close();
  server.kill();
}
