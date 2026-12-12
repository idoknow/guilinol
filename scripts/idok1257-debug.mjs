// IDOK-1257 temporary boot debug
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'
const server = await preview({root: 'web', configFile: 'web/vite.config.ts', preview: {host: '127.0.0.1', port: 0}})
const browser = await chromium.launch(browserOptions())
const page = await browser.newPage({viewport: {width: 800, height: 500}})
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text().slice(0, 300)) })
page.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0, 500)))
await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?verify&radius=384&time=11`)
await page.waitForTimeout(30000)
console.log('STATE', await page.evaluate(() => ({
  viewer: !!window.viewer,
  stats: window.viewer?.stats ?? null,
  veil: document.querySelector('#veil, .veil, [class*=veil]')?.textContent?.slice(0, 120) ?? null,
  body: document.body.innerText.slice(0, 200),
})))
await browser.close(); await server.close()