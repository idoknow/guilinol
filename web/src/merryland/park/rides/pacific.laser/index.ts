import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'pacific.laser',
  flow,
  mount: () => ({}),
}

export default mod
