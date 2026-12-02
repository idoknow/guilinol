// IDOK-750 gameplay promo edit (16:9). Beat-locked hard cuts through the gameplay montage.
//   node scripts/promo/edit-play.mjs [--dir captures/promo-play] [--draft]
// Inputs: <dir>/<shot>.mp4 from play.mjs (rendered at dur × 1.5), <dir>/music/{shanshui,city}.wav
// (see the music note below) and
// <dir>/music/sfx-{riser,impact,whoosh}.wav from sfx.py.
// Structure: 象鼻山 opening with the title (guzheng) → raft on the Li (guzheng closes, synth build) →
// drums land on the first gameplay cut → one gameplay per 8–12 beats, hard cuts on the beat →
// 日月双塔 by night dissolves in, blurs to white behind the logo while the guzheng outro returns.
import {chromium} from 'playwright'
import {existsSync} from 'node:fs'
import {mkdir, readFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {parseArgs} from 'node:util'
import {shots} from './play-shots.mjs'

const {values:opt} = parseArgs({options:{dir:{type:'string',default:'captures/promo-play'}, draft:{type:'boolean',default:false}, slack:{type:'string',default:'1.5'}}})
const V = 'h', dir = opt.dir, W = 1920, H = 1080
// Music v2 (Rock 12-02: new BGM, not the IDOK-159 pair). BudgetPixel AI, CC BY 4.0:
//  opening/ending  "Silk Road Reverie" (erhu)          → <dir>/music/erhu.wav
//  gameplay        "Bright K-Pop Energy" → <dir>/music/kpop.wav
// K-pop: beat 0.56257 s (106.66 BPM, from the groove's onset autocorrelation; librosa's beat_track said
// 107.67, which drifts 5 ms per beat), drums drop on the transient at 7.865 s, groove to ~31.5 s.
const P = 0.56257
const KP_DROP = 7.865, KP_BEAT0 = KP_DROP - 8*P, KP_PHRASE = 16*P   // splice: one 16-beat phrase into the groove
const CUT = 1/30

// [shot, timing, caption corner] — corners keep captions off each gameplay's own UI.
const edl = [
  ['p01',{sec:5.6,skip:.4}], ['p02',{sec:4.4,skip:.5}],
  ['p03',{beats:8,cut:true,drop:true}], ['p04',{beats:6,cut:true,pos:'tr'}], ['p05',{beats:4,cut:true}],
  ['p06',{beats:4,cut:true,pos:'tr'}], ['p08',{beats:8,cut:true,pos:'tr',skip:.3}], ['p09',{beats:6,cut:true,pos:'mr',skip:.25}],
  ['p10',{beats:4,cut:true}], ['p11',{beats:6,cut:true,pos:'mr',skip:.2}], ['p12',{beats:8,cut:true}],
  ['p13',{beats:4,cut:true,pos:'tl',skip:1.6}], ['p14',{beats:6,cut:true,skip:.5}],
  ['p18',{sec:9,cut:true}],
].filter(([id])=>existsSync(`${dir}/${id}.mp4`))
const prerollBeats = 8
const SCENERY_FADE = .6

const clips = edl.map(([id,o])=>{const shot=shots.find(s=>s.id===id);return {id,...o,shot,rendered:Math.min(shot.dur*Number(opt.slack),o.max??Infinity)-(o.skip??0)}})
let t = 0
for(const [i,c] of clips.entries()){
  c.d = i===0 ? 0 : c.cut ? CUT : c.fade ?? SCENERY_FADE
  c.b = t
  t += c.beats ? c.beats*P : c.sec
}
const total = t
const dropAt = (clips.find(c=>c.drop)??clips.find(c=>c.cut)).b
for(const [i,c] of clips.entries()){
  const next = clips[i+1]
  // hard cuts land on the frame nearest the beat; dissolves straddle their boundary
  const start = x=>x.cut ? Math.round(x.b*30)/30 : x.b - x.d/2
  c.from = start(c)
  c.len = (next ? (next.cut ? start(next) : next.b + next.d/2) : total) - c.from
  if(c.len > c.rendered + .25) console.log(`  ! ${c.id} needs ${c.len.toFixed(2)}s of ${c.rendered}s (last frame held)`)
}

// ---- captions --------------------------------------------------------------------------------
const names = {
  p02:['坐竹筏 游漓江','BAMBOO RAFT ON THE LI RIVER'], p03:['骑电驴 穿老城','E-BIKE ACROSS TOWN'], p04:['开车 跑出租','TAXI RUNS'],
  p05:['坐公交 看桂林','CITY BUS'], p06:['开一家米粉店','RUN A RICE-NOODLE SHOP'], p08:['漓江边 钓鱼','FISHING ON THE LI RIVER'],
  p09:['桂柳麻将','GUILIN MAHJONG'], p10:['辅警执勤','TRAFFIC DUTY'], p11:['无人机 航拍','DRONE FLIGHT'],
  p12:['直升机 观光','HELICOPTER TOUR'], p13:['拍照 打卡','PHOTO MODE'], p14:['升旗 敬礼','FLAG RAISING'], p18:['日月双塔','SUN & MOON PAGODAS'],
}
const caps = clips.filter(c=>names[c.id]).map(c=>{
  const inAt = c.b + (c.cut ? .12 : .35), outAt = c.b + (c.beats?c.beats*P:c.sec) - (c.cut ? .18 : .45)
  return {id:c.id, zh:names[c.id][0], en:names[c.id][1], pos:c.pos??'bl', inAt, len:Math.min(outAt-inAt, c.id==='p18'?3.2:99)}
})
const title = {inAt:.6, len:4.2}
const capsShown = caps
const endStart = total-5.0

await mkdir(`${dir}/cards`,{recursive:true})
const logo = 'data:image/png;base64,'+(await readFile('scripts/promo/logo-alpha.png')).toString('base64')
const serif = `'Noto Serif CJK SC',serif`, sans = `'Noto Sans CJK SC','Noto Sans CJK JP',sans-serif`
const portrait = false
const browser = await chromium.launch()
const page = await browser.newPage({viewport:{width:W,height:H}})
async function card(name,html){
  await page.setContent(`<html><body style="margin:0;width:${W}px;height:${H}px;background:transparent;overflow:hidden">${html}</body></html>`)
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:`${dir}/cards/${name}-${V}.png`,omitBackground:true})
}
// A seal-and-ink lower third; placement per shot. A soft dark pool behind it keeps it readable on UI.
const place = {bl:'left:96px;bottom:96px', tl:'left:96px;top:96px', tr:'right:96px;top:150px', mr:'right:96px;top:42%'}
for(const c of capsShown){
  const right = c.pos==='tr'||c.pos==='mr'
  const pool = `<div style="position:absolute;${place[c.pos]};width:720px;height:240px;transform:translate(${right?'90px':'-90px'},${c.pos==='bl'?'60px':'-60px'});background:radial-gradient(ellipse at ${right?'70%':'30%'} 50%,rgba(0,0,0,.42),rgba(0,0,0,0) 70%)"></div>`
  const block = `<div style="position:absolute;${place[c.pos]};color:#f8f5ee;display:flex;align-items:center;gap:22px;flex-direction:${right?'row-reverse':'row'};text-align:${right?'right':'left'}">
      <div style="width:64px;height:64px;border-radius:8px;background:#b8432f;color:#f8eee0;font-family:${serif};font-weight:700;font-size:38px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,.3)">玩</div>
      <div><div style="font-family:${serif};font-weight:700;font-size:64px;letter-spacing:.12em;line-height:1.1;text-shadow:0 2px 14px rgba(0,0,0,.5)">${c.zh}</div>
      <div style="font-family:${sans};font-size:30px;letter-spacing:.24em;margin-top:10px;opacity:.92;text-shadow:0 1px 8px rgba(0,0,0,.5)">${c.en}</div></div></div>`
  await card(`cap-${c.id}`, pool+block)
}
await card('title',`<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;padding:150px 0 0 150px;color:#1f3d36">
  <div style="position:absolute;left:-80px;top:40px;width:1200px;height:560px;background:radial-gradient(ellipse at 40% 50%,rgba(255,255,255,.6),rgba(255,255,255,0) 68%)"></div>
  <div style="position:relative;font-family:${serif};font-weight:700;font-size:132px;letter-spacing:.24em;text-shadow:0 0 24px rgba(255,255,255,.8)">网上桂林</div>
  <div style="position:relative;font-family:${sans};font-size:36px;letter-spacing:.5em;margin:20px 0 0 .3em;color:#2f5d4f;text-shadow:0 0 14px rgba(255,255,255,.9)">GUILIN · ONLINE</div>
  <div style="position:relative;font-family:${serif};font-weight:600;font-size:42px;letter-spacing:.3em;margin:34px 0 0 .1em;padding:10px 26px;color:#1f3d36;background:rgba(255,255,255,.62);border-radius:6px">在桂林城里，想怎么玩就怎么玩</div></div>`)
await card('logo',`<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
  <img src="${logo}" style="width:360px;image-rendering:pixelated">
  <div style="margin-top:24px;font-family:${sans};font-size:34px;letter-spacing:.16em;color:#2f5d3a">glol.rcpd.cc</div></div>`)
await browser.close()

// ---- picture ---------------------------------------------------------------------------------
const inputs = [], f = []
for(const c of clips){const file=`${dir}/${c.id}.mp4`;if(!existsSync(file))throw Error(`missing ${file}`);inputs.push('-i',file)}
// Every clip is placed on an absolute timeline over a black base. (An xfade chain rounded each join
// and the picture drifted up to 9 frames ahead of the music by the last city cut.)
f.push(`color=black:s=${W}x${H}:r=30:d=${total.toFixed(4)},format=yuv420p[base]`)
let prev='base'
clips.forEach((c,i)=>{
  const fade = i===0 || c.cut ? '' : `,fade=t=in:st=0:d=${c.d}:alpha=1`
  f.push(`[${i}:v]trim=start=${c.skip??0},setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${Math.round(c.len*30)+1},`+
    `scale=${W}:${H},format=yuva420p${fade},setpts=PTS-STARTPTS+${Math.round(c.from*30)}/(30*TB)[c${i}]`,
    `[${prev}][c${i}]overlay=0:0:eof_action=pass:format=yuv420[x${i}]`)
  prev=`x${i}`
})
// Ending: the picture blurs in two stages and washes to white; the logo settles in the centre.
const e0 = endStart
// Only the tail is blurred (blurring the whole film made the edit 10× slower).
f.push(`[${prev}]split=2[hd0][tl0]`,`[hd0]trim=0:${e0.toFixed(4)},setpts=PTS-STARTPTS[hd]`,
  `[tl0]trim=${e0.toFixed(4)},setpts=PTS-STARTPTS,split=3[p0][p1][p2]`,
  `[p1]gblur=sigma=${portrait?10:12}[b1]`, `[p2]gblur=sigma=${portrait?40:48}:steps=3[b2]`,
  `[p0][b1]blend=all_expr='A+(B-A)*clip(T/1.2\\,0\\,1)'[q1]`,
  `[q1][b2]blend=all_expr='A+(B-A)*clip((T-0.9)/1.4\\,0\\,1)'[q2]`,
  `[hd][q2]concat=n=2:v=1:a=0,settb=1/30,setpts=N/30/TB[q3]`)
prev='q3'
let n = clips.length
const layer = (png,from,len,label,fadeIn=.5,fadeOut=.5)=>{
  const span = len ?? (total-from)
  inputs.push('-loop','1','-framerate','30','-t',(span+(len==null?.3:0)).toFixed(3),'-i',png)   // +0.3: no black last frame
  const out = len==null ? '' : `,fade=t=out:st=${(span-fadeOut).toFixed(3)}:d=${fadeOut}:alpha=1`
  f.push(`[${n}:v]format=rgba,fade=t=in:st=0:d=${fadeIn}:alpha=1${out},setpts=PTS-STARTPTS+${from.toFixed(3)}/TB[o${n}]`,
    `[${prev}][o${n}]overlay=0:0:format=auto:eof_action=pass[${label}]`)
  prev=label; n++
}
layer(`${dir}/cards/title-${V}.png`,title.inAt,title.len,'t0',.9,.9)
capsShown.forEach((c,i)=>layer(`${dir}/cards/cap-${c.id}-${V}.png`,c.inAt,c.len,`k${i}`,c.len>2?.45:.3,.35))
f.push(`color=white:s=${W}x${H}:r=30:d=${(total-e0-1.3+.3).toFixed(3)},format=rgba,fade=t=in:st=0:d=1.6:alpha=1,setpts=PTS-STARTPTS+${(e0+1.3).toFixed(3)}/TB[white]`,`[${prev}][white]overlay=0:0:eof_action=pass[w1]`)
prev='w1'
layer(`${dir}/cards/logo-${V}.png`,e0+1.1,null,'lg',1.3)
f.push(`[${prev}]format=yuv420p[vout]`)

// ---- music -----------------------------------------------------------------------------------
const a = `${dir}/music/erhu.wav`, b = `${dir}/music/kpop.wav`, audio = []
if(existsSync(a)&&existsSync(b)){
  const ms = x=>Math.round(x*1000)
  const build = KP_DROP-KP_BEAT0                     // 8 beats of k-pop build under the raft
  const kpStart = dropAt - build
  const montageEnd = clips.find(c=>c.id==='p18')?.b ?? e0
  // Pass 1: build + groove for 40 beats; pass 2 re-enters one phrase into the groove, so the k-pop
  // reaches its own outro (~30.2 s in the file) as the night shot cuts in.
  const pass1 = build + 40*P, p2At = kpStart + pass1, p2From = KP_DROP + KP_PHRASE
  inputs.push('-i',a); const ia=n++
  inputs.push('-ss',KP_BEAT0.toFixed(3),'-i',b); const ib=n++
  inputs.push('-ss',p2From.toFixed(3),'-i',b); const ib2=n++
  const erhuTail = total - montageEnd + .6
  inputs.push('-ss',(55 - erhuTail - .3).toFixed(3),'-i',a); const ic=n++
  const sfx = name=>`${dir}/music/sfx-${name}.wav`
  const riserAt = kpStart, risePos = montageEnd + 1.2
  inputs.push('-i',sfx('riser')); const ir=n++; inputs.push('-i',sfx('impact')); const ii=n++; inputs.push('-i',sfx('whoosh')); const iw=n++
  f.push(`[${ir}:a]volume=0.30,adelay=${ms(riserAt)}|${ms(riserAt)}[sr]`,
    `[${ii}:a]volume=0.50,adelay=${ms(dropAt)}|${ms(dropAt)}[si]`,
    `[${iw}:a]volume=0.28,adelay=${ms(risePos)}|${ms(risePos)}[sw]`)
  f.push(
    // erhu opening, closing through a falling low-pass over the k-pop build
    `[${ia}:a]atrim=0:${(dropAt+.3).toFixed(3)},asetpts=PTS-STARTPTS,volume=1.6,`+
      `lowpass=f=1800:enable='gte(t,${kpStart.toFixed(3)})',lowpass=f=700:enable='gte(t,${(kpStart+build*.6).toFixed(3)})',`+
      `afade=t=in:st=0:d=1.2,afade=t=out:st=${kpStart.toFixed(3)}:d=${(build+.3).toFixed(3)}:curve=qsin[ga]`,
    `[${ib}:a]atrim=0:${(pass1+.012).toFixed(3)},asetpts=PTS-STARTPTS,`+
      `highpass=f=600:enable='lt(t,${(build*.5).toFixed(3)})',afade=t=in:st=0:d=${(build*.8).toFixed(3)}:curve=qsin,`+
      `afade=t=out:st=${(pass1-.012).toFixed(3)}:d=0.012,adelay=${ms(kpStart)}|${ms(kpStart)}[k1]`,
    `[${ib2}:a]asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.012,`+
      `afade=t=out:st=${(montageEnd-p2At+.4).toFixed(3)}:d=2.8:curve=qsin,adelay=${ms(p2At)}|${ms(p2At)}[k2]`,
    `[${ic}:a]atrim=0:${erhuTail.toFixed(3)},asetpts=PTS-STARTPTS,volume=1.6,afade=t=in:st=0:d=1.8:curve=qsin,afade=t=out:st=${(erhuTail-1.8).toFixed(3)}:d=1.6,`+
      `adelay=${ms(montageEnd-.3)}|${ms(montageEnd-.3)}[go]`,
    `[ga][k1][k2][go][sr][si][sw]amix=inputs=7:normalize=0:duration=longest,atrim=0:${total.toFixed(3)},loudnorm=I=-16.5:TP=-1.5:LRA=9[aout]`)
  audio.push('-map','[aout]','-c:a','aac','-b:a','224k','-ar','48000')
} else console.log('no music — rendering silent')

const outFile = `${dir}/glol-promo-play.mp4`
const r = spawnSync('ffmpeg',['-y','-loglevel','error',...inputs,'-filter_complex',f.join(';'),'-map','[vout]',...audio,
  '-c:v','libx264','-preset',opt.draft?'veryfast':'medium','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','-t',total.toFixed(3),outFile],{stdio:'inherit'})
if(r.status)throw Error('ffmpeg failed')
console.log(outFile,`${total.toFixed(2)}s; drums on the cut at ${dropAt.toFixed(2)}s; ending from ${e0.toFixed(2)}s`)
console.log(clips.map(c=>`${c.id}@${c.b.toFixed(2)}`).join(' '))
