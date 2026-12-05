import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'pacific.bungee',
  flow,
  mount: () => ({}),
}

export default mod
