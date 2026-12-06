// No.18 High School of Guilin (OSM way/691001675; IDOK-709). Closed campus on Hengtang Road:
// drone wrecks inside return to the public street outside the main gate.

// Campus outline in world metres, 0.8 m inside the mapped wall.
const RING:readonly (readonly [number,number])[]=[
  [5191.4,5225.4],[5275.1,5201.6],[5297.0,5176.5],[5302.2,5176.4],[5309.0,5176.1],[5316.7,5176.5],
  [5322.3,5176.8],[5325.9,5182.4],[5476.9,5130.9],[5485.8,5116.9],[5490.0,5090.9],[5502.1,5042.2],
  [5510.8,5012.3],[5531.0,4945.3],[5528.9,4941.3],[5517.3,4940.3],[5466.8,4942.6],[5448.1,4934.1],
  [5402.0,4927.6],[5376.2,4703.9],[5320.9,4742.5],[5334.7,4916.1],[5289.7,4928.3],[5229.9,4926.2],
]

export function inGuilinEighteen(x:number,z:number){
  if(x<5191||x>5532||z<4703||z>5226)return false
  let inside=false
  for(let i=0,j=RING.length-1;i<RING.length;j=i++){
    const [ax,az]=RING[i]!,[bx,bz]=RING[j]!
    if(az>z!==bz>z&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside
  }
  return inside
}
