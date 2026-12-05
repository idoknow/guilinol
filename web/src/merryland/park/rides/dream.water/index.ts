import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'dream.water',
  flow,
  mount: () => ({}),
}

export default mod
