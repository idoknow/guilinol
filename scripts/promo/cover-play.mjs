// IDOK-750 cover: 象鼻山 still (from the `cover*` shots) + title block in the open left third.
//   node scripts/promo/cover-play.mjs <frame.png> <out.png>
import {chromium} from 'playwright'
import {readFile} from 'node:fs/promises'
const [src, out] = process.argv.slice(2)
const bg = 'data:image/png;base64,'+(await readFile(src)).toString('base64')
const serif = `'Noto Serif CJK SC',serif`, sans = `'Noto Sans CJK SC',sans-serif`
const tags = ['骑电驴','开出租','米粉店','钓鱼','麻将','无人机','直升机']
const browser = await chromium.launch()
const page = await browser.newPage({viewport:{width:1920,height:1080}})
await page.setContent(`<html><body style="margin:0;width:1920px;height:1080px;overflow:hidden;position:relative;background:#000">
  <img src="${bg}" style="position:absolute;inset:0;width:1920px;height:1080px;object-fit:cover">
  <div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(20,32,28,.62) 0%,rgba(20,32,28,.34) 34%,rgba(20,32,28,0) 56%)"></div>
  <div style="position:absolute;left:130px;top:250px;color:#fbf6ea">
    <div style="display:flex;align-items:center;gap:30px">
      <div style="width:104px;height:104px;border-radius:12px;background:#b8432f;display:flex;align-items:center;justify-content:center;font-family:${serif};font-weight:700;font-size:64px;color:#f8eee0;box-shadow:0 4px 18px rgba(0,0,0,.35)">桂</div>
      <div style="font-family:${serif};font-weight:700;font-size:168px;letter-spacing:.16em;line-height:1;text-shadow:0 4px 30px rgba(0,0,0,.45)">网上桂林</div>
    </div>
    <div style="font-family:${sans};font-size:38px;letter-spacing:.62em;margin:34px 0 0 140px;opacity:.95;text-shadow:0 2px 12px rgba(0,0,0,.5)">GUILIN · ONLINE</div>
    <div style="font-family:${serif};font-size:50px;letter-spacing:.2em;margin:70px 0 0 6px;text-shadow:0 2px 16px rgba(0,0,0,.55)">在桂林城里，想怎么玩就怎么玩</div>
    <div style="display:flex;gap:16px;margin:34px 0 0 6px">${tags.map(t=>`<span style="font-family:${sans};font-size:30px;letter-spacing:.12em;padding:10px 22px;border:2px solid rgba(251,246,234,.75);border-radius:40px;background:rgba(20,32,28,.28)">${t}</span>`).join('')}</div>
  </div>
  <div style="position:absolute;left:136px;bottom:84px;font-family:${sans};font-size:34px;letter-spacing:.2em;color:#f3d79a;text-shadow:0 2px 10px rgba(0,0,0,.6)">glol.rcpd.cc</div>
</body></html>`)
await page.evaluate(()=>document.fonts.ready)
await page.screenshot({path:out})
await browser.close()
console.log(out)
