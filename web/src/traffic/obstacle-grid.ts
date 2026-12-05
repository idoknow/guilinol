import type {Actor, Position} from './sim.ts'

export class TrafficObstacleGrid {
  private obstacles=new Map<number,(Position|Actor)[]>()
  private obstaclePool:(Position|Actor)[][]=[]
  private activeObstacleBins:(Position|Actor)[][]=[]
  get(key: number) { return this.obstacles.get(key) }
  add(item:Position|Actor){
    const key=Math.floor(item.x/16)*65536+Math.floor(item.z/16)
    let bin=this.obstacles.get(key)
    if(!bin){
      bin=this.obstaclePool.pop()??[]
      this.obstacles.set(key,bin)
      this.activeObstacleBins.push(bin)
    }
    bin.push(item)
  }
  clear() {
    for(let i=0;i<this.activeObstacleBins.length;i++){
      const bin=this.activeObstacleBins[i]
      bin.length=0
      this.obstaclePool.push(bin)
    }
    this.activeObstacleBins.length=0
    this.obstacles.clear()
  }
}
