import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'dream.scream',
  flow,
  mount: () => ({}),
}

export default mod
