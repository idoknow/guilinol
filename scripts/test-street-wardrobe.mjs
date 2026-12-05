import assert from 'node:assert/strict'
import {OUTFIT_ITEMS_BY_ID, TOP_CRAFT, BOTTOM_CRAFT, FEMALE_SKIRT} from '../web/src/game/catalog.ts'
import {streetSeason, streetTemplateCount, streetTemplateIndex, streetWardrobe} from '../web/src/traffic/street-wardrobe.ts'

for (const [season,month] of [['short',7],['long',3],['outer',12]]) {
  assert.equal(streetSeason(Date.UTC(2026,month-1,15)),season)
  const styles=new Map()
  for(let index=0;index<streetTemplateCount;index++) {
    const {style,outfit}=streetWardrobe(index,season)
    for(const [slot,id] of Object.entries(outfit)) assert.equal(OUTFIT_ITEMS_BY_ID[id]?.slot,slot,id)
    const short=['top_starter_sport','top_starter_outdoor','top_linen_shirt'].includes(outfit.top)||TOP_CRAFT[outfit.top]?.sleeve==='short'
    assert.equal(short,season==='short',outfit.top)
    assert.ok(!['short','knee'].includes(BOTTOM_CRAFT[outfit.bottom]?.length) && !FEMALE_SKIRT[outfit.bottom],outfit.bottom)
    assert.equal(outfit.shoes==='shoes_starter_office',style==='business')
    if(style==='business')assert.equal(outfit.top,season==='short'?'top_linen_shirt':'top_starter_office')
    if(outfit.top==='top_starter_denim')assert.notEqual(BOTTOM_CRAFT[outfit.bottom]?.fabric,'denim',outfit.bottom)
    if(!styles.has(style))styles.set(style,new Set())
    styles.get(style).add(JSON.stringify(outfit))
  }
  assert.equal(styles.size,7)
  for(const variants of styles.values())assert.ok(variants.size>=3)
  const sample=Array.from({length:50},(_,index)=>`actor_${17+index*79}`)
  const resolve=id=>streetWardrobe(streetTemplateIndex(id),season)
  assert.deepEqual(sample.toReversed().map(resolve).reverse(),sample.map(resolve))
}
console.log('7 styles × 3 outfits × 3 seasons; 50 actor IDs reproduced in reverse order')
