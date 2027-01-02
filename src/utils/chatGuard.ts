export function validateChatBody(raw:unknown) {
  if(!raw||typeof raw!=='object'||Array.isArray(raw)) return null;
  const b=raw as Record<string,unknown>;
  const {messages,stream=false,maxTokens=800,temperature=0.45,jsonMode=false}=b;
  if(!Array.isArray(messages)||messages.length<1||messages.length>40||
    typeof stream!=='boolean'||typeof jsonMode!=='boolean'||
    typeof maxTokens!=='number'||!Number.isInteger(maxTokens)||maxTokens<1||maxTokens>2048||
    typeof temperature!=='number'||!Number.isFinite(temperature)||temperature<0||temperature>1) return null;
  let total=0;
  const clean:{role:string;content:string}[]=[];
  for(const m of messages){
    if(!m||typeof m!=='object'||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()||m.content.length>24000) return null;
    total+=m.content.length;if(total>48000)return null;
    clean.push({role:m.role,content:m.content});
  }
  if(!clean.some(m=>m.role==='user'))return null;
  return {messages:clean,stream,maxTokens,temperature,jsonMode};
}
export class ChatAdmission {
  private minute=-1;private day=-1;private daily=0;private global=0;private active=0;
  private clients=new Map<string,number>();
  acquire(client:string,now=Date.now()):(()=>void)|null {
    const minute=Math.floor(now/60000),day=Math.floor(now/86400000);
    if(day!==this.day){this.day=day;this.daily=0;}
    if(minute!==this.minute){this.minute=minute;this.global=0;this.clients.clear();}
    const count=this.clients.get(client)??0;
    if(count>=5||this.global>=30||this.daily>=500||this.active>=4)return null;
    this.clients.set(client,count+1);this.global++;this.daily++;this.active++;
    let released=false;return ()=>{if(!released){released=true;this.active--;}};
  }
}
