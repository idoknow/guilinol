// IDOK-1022: 叫车热键 H 与开汽车喇叭键共用 KeyH。决定按下 H 时叫车模块该做什么（纯逻辑，供 Node 测试）。
// 'horn'：开汽车、骑电摩（仪表条写着 H 喇叭）中，交给喇叭（ui/walk.ts），叫车模块不弹提示、不 preventDefault。
// 'hail'：步行，真正叫车。'toast'：自行车、乘船等没有喇叭的，提示先下车再叫车。
export type TaxiHotkeyAction = 'horn' | 'hail' | 'toast'

export function taxiHotkeyAction(ride: string | undefined, vehicle: string | undefined): TaxiHotkeyAction {
  if (ride === 'car' || ride === 'bike') return 'horn'
  return vehicle === 'foot' ? 'hail' : 'toast'
}
