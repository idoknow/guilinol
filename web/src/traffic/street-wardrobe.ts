import type {AvatarOutfit} from '../../../lib/avatar'

type Layers = {short: string; long: string; outer: string}
type Profile = {style:string; formality:'formal'|'casual'|'work'; layers:Layers; pants:[string,string,string]; shoes:string[]; bags:string[]}

const officePants: Profile['pants'] = ['bottom_daily_drape_crop','bottom_default_pants','bottom_starter_office']
const everyday: Profile['pants'] = ['bottom_daily_raw_straight','bottom_daily_cream_straight','bottom_default_pants']
const sneakers = ['shoes_default_sneaker','shoes_guilin_canvas']
const tote = ['bag_none','bag_linen_tote']
const profiles: Profile[] = [
  {style:'commuter',formality:'casual',layers:{short:'top_daily_knitpolo',long:'top_default_tee',outer:'top_starter_knit'},pants:officePants,shoes:sneakers,bags:tote},
  {style:'casual',formality:'casual',layers:{short:'top_daily_droptee',long:'top_daily_breton',outer:'top_starter_denim'},pants:['bottom_daily_drape_crop','bottom_daily_cream_straight','bottom_default_pants'],shoes:sneakers,bags:tote},
  {style:'sport',formality:'casual',layers:{short:'top_starter_sport',long:'top_guilin_hoodie',outer:'top_starter_track'},pants:['bottom_starter_track','bottom_starter_campus','bottom_starter_shell'],shoes:['shoes_starter_sport','shoes_starter_track'],bags:['bag_none']},
  {style:'student',formality:'casual',layers:{short:'top_daily_droptee',long:'top_daily_layered',outer:'top_daily_varsity'},pants:everyday,shoes:sneakers,bags:['bag_none']},
  {style:'housekeeping',formality:'work',layers:{short:'top_linen_shirt',long:'top_default_tee',outer:'top_daily_utility'},pants:['bottom_default_pants','bottom_daily_raw_straight','bottom_starter_plaid'],shoes:sneakers,bags:['bag_none']},
  {style:'tourist',formality:'casual',layers:{short:'top_starter_outdoor',long:'top_daily_halfzip',outer:'top_starter_shell'},pants:everyday,shoes:['shoes_lijiang_trail','shoes_starter_outdoor'],bags:['bag_none','bag_lijiang_sling']},
  {style:'business',formality:'formal',layers:{short:'top_linen_shirt',long:'top_starter_office',outer:'top_starter_office'},pants:officePants,shoes:['shoes_starter_office'],bags:['bag_none']},
]

export const streetTemplateCount = profiles.length * 3

export function streetTemplateIndex(id:string) {
  let hash = 2166136261
  for (let index=0; index<id.length; index++) hash=Math.imul(hash^id.charCodeAt(index),16777619)
  return (hash>>>0)%streetTemplateCount
}

export function streetSeason(timestamp:number):keyof Layers {
  const month = new Date(timestamp + 8*3600_000).getUTCMonth()+1
  return month>=5 && month<=9 ? 'short' : month===12 || month<=2 ? 'outer' : 'long'
}

export function streetWardrobe(index:number, season:keyof Layers) {
  const profile=profiles[index%profiles.length], variant=Math.floor(index/profiles.length)
  const outfit:AvatarOutfit={top:profile.layers[season],bottom:profile.pants[variant],shoes:profile.shoes[variant%profile.shoes.length],hat:'hat_none',bag:profile.bags[variant%profile.bags.length]}
  return {style:profile.style,formality:profile.formality,outfit}
}
