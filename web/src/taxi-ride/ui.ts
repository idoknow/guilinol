// 龟龟打车的画面件（IDOK-840）：车牌签（派车 / 到了）、上车朱印（过场在 sky.ts）。样式在 taxi-ride.css，只用 theme.css 令牌。
import './taxi-ride.css'
import {registerPageUI} from '../capture-page'

/** 品牌小像：俯视的小龟，24 网格刻线，颜色跟 currentColor。地图和转场也用它。 */
export const TURTLE_SVG = `<svg class="tx-turtle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.6c3.4 0 5.4 2.6 5.4 6s-2 6.2-5.4 6.2-5.4-2.8-5.4-6.2 2-6 5.4-6z"/><path d="m12 9.6 2.3 1.5v2.8L12 15.4l-2.3-1.5v-2.8z"/><path d="M12 6.6v3M14.3 11.1l2.6-1.2M14.3 13.9l2.3 1.6M12 15.4v3.4M9.7 13.9l-2.3 1.6M9.7 11.1 7.1 9.9"/><path d="M10.3 6.8c-.5-2.4.3-4.1 1.7-4.1s2.2 1.7 1.7 4.1"/><path d="m16.3 8.4 2.9-1.7M7.7 8.4 4.8 6.7M16.4 17.2l2.1 2.1M7.6 17.2l-2.1 2.1M12 18.8v2"/></svg>`

export interface TaxiUi {
  coming(plate:string,metres:number):void
  ready(plate:string,metres:number,canBoard:boolean):void
  hide():void
  dispose():void
}

export function createTaxiUi(on:{board():void;cancel():void}):TaxiUi {
  const tag = document.createElement('section'); tag.className = 'tx-tag'; tag.dataset.taxiUi = ''; tag.hidden = true
  tag.setAttribute('aria-label','龟龟打车')
  tag.innerHTML = `<i class="tx-mark">${TURTLE_SVG}</i><b>龟龟打车</b><span class="tx-plate ui-num"></span><span class="tx-state ui-num"></span><button type="button" data-taxi="cancel">取消</button><span class="tx-sr" aria-live="polite"></span>`
  const board = document.createElement('div'); board.className = 'tx-board'; board.dataset.taxiUi = ''; board.hidden = true
  board.innerHTML = '<button type="button" class="ui-seal-btn" data-taxi="board"><kbd class="ui-key">F</kbd>上车</button>'
  document.body.append(tag,board)
  registerPageUI(tag,true); registerPageUI(board,true)
  const plateText = tag.querySelector('.tx-plate')!, state = tag.querySelector('.tx-state')!, live = tag.querySelector('.tx-sr')!
  tag.querySelector('button')!.onclick = ()=>on.cancel()
  board.querySelector('button')!.onclick = ()=>on.board()
  let last = ''
  function show(plate:string,text:string,spoken:string,canBoard:boolean) {
    const key = plate+text+canBoard; if(key===last) return
    last = key
    plateText.textContent = plate; state.textContent = text
    if(live.textContent!==spoken) live.textContent = spoken
    tag.hidden = false; board.hidden = !canBoard
  }
  return {
    coming:(plate,metres)=>show(plate,`${Math.max(5,Math.round(metres/5)*5)} 米`,'车在路上',false),
    ready:(plate,metres,canBoard)=>show(plate,metres>12?`已到 · ${Math.round(metres/5)*5} 米`:'已到','车到了',canBoard),
    hide(){last = ''; tag.hidden = true; board.hidden = true},
    dispose(){tag.remove(); board.remove()},
  }
}
