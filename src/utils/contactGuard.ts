export function validateContact(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
  const b=raw as Record<string,unknown>;
  if(typeof b.name!=='string'||typeof b.email!=='string'||typeof b.message!=='string')return null;
  const name=b.name.trim(),email=b.email.trim(),message=b.message.trim();
  if(!name||name.length>100||/[\x00-\x1f\x7f]/.test(name)||email.length>254||
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(email)||
    !message||message.length>5000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(message))return null;
  return {name,email,message};
}
export class ContactAdmission {
  private window=-1;private total=0;private active=0;private peers=new Map<string,number>();
  acquire(peer:string,now=Date.now()):(()=>void)|null {
    const window=Math.floor(now/3600000);
    if(window!==this.window){this.window=window;this.total=0;this.peers.clear();}
    const n=this.peers.get(peer)??0;
    if(n>=5||this.total>=30||this.active>=2)return null;
    this.peers.set(peer,n+1);this.total++;this.active++;
    let done=false;return ()=>{if(!done){done=true;this.active--;}};
  }
}
