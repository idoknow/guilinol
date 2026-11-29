import type {Landmark} from './landmarks'

// Landmarks modelled after the pinned world was packed. A world that already lists an id keeps its own entry.
const ADDED:Landmark[]=[
  {id:'xinyi_bridge',name:'信义桥',file:'landmarks/xinyi_bridge.glb',position:[-1879.63,146.1,276.89],rotation:82.746,
    collision:'mesh',lods:['lod0','lod1'],sphere:[1.282,7.053,0,27.312],bytes:39908},
]

export function addLandmarks(manifest:{landmarks?:Landmark[]}){
  const listed=manifest.landmarks??=[]
  for(const entry of ADDED)if(!listed.some(({id})=>id===entry.id))listed.push(entry)
}
