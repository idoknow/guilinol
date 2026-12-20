import {FrameQueue} from './pose-wire.mjs'
import type {Pose} from './net-players'

type Packet={buffer:ArrayBuffer,receivedAt:number}
export function poseChannel(worker:Worker, move:(id:string,pose:Pose,receivedAt:number)=>void, failed:()=>void) {
  let queue=new FrameQueue<Packet>(), generation=0, closed=false
  let active:{generation:number,receivedAt:number}|undefined
  function pump(){
    if(closed||active)return
    const packet=queue.shift();if(!packet)return
    const {buffer,receivedAt}=packet
    active={generation,receivedAt}
    worker.postMessage(buffer,[buffer])
  }
  worker.onmessage=({data})=>{
    const frame=active
    if(closed||!frame)return
    active=undefined
    // A prior connection's malformed frame must not downgrade its successor.
    if(frame.generation===generation){
      if(!data){failed();return}
      for(const pose of data.players)move(pose.id,pose,frame.receivedAt)
    }
    pump()
  }
  worker.onerror=()=>{if(!closed)failed()}
  return {
    push(buffer:ArrayBuffer,receivedAt=performance.now()){
      if(!closed&&queue.put({buffer,receivedAt},buffer.byteLength))pump()
    },
    invalidate(){generation++;queue=new FrameQueue()},
    close(){closed=true;queue=new FrameQueue();worker.onmessage=null;worker.onerror=null;worker.terminate()},
  }
}
