import { once } from 'node:events';
import type { ServerResponse } from 'node:http';

/** Await every write, cancel the reader on disconnect/deadline, never retry a committed stream. */
export async function pipeChatStream(body: ReadableStream<Uint8Array>, response: ServerResponse, signal: AbortSignal): Promise<void> {
  const reader=body.getReader();
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  response.once('close',abort);
  try {
    while(!signal.aborted&&!response.destroyed){
      const {done,value}=await reader.read();
      if(signal.aborted||response.destroyed) throw new Error('Stream cancelled');
      if(done){response.end();return;}
      if(!response.write(value)) await once(response,'drain',{signal});
    }
    throw new Error('Stream cancelled');
  } finally {
    signal.removeEventListener('abort',abort);
    response.removeListener('close',abort);
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
