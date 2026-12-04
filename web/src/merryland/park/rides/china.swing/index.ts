import type { ParkMod } from '../../mods/host.ts'
import flow from './flow.ts'

const mod: ParkMod = {
  id: 'china.swing',
  flow,
  mount: () => ({}),
}

export default mod
