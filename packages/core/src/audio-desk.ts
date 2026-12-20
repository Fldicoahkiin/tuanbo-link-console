import { pinyin } from 'pinyin-pro';
import { deskBookSchema,deskProjectSchema,type DeskBook,type DeskCard,type DeskProject,type DeskTask } from '@tb/schema';

export function deskProject(id:string,name:string):DeskProject {
  return deskProjectSchema.parse({id,name,groups:[{id:'first',name:'开场',color:'#409cff'}]});
}
export function newDeskBook():DeskBook {
  return deskBookSchema.parse({projects:[deskProject('default','我的演出')],active:'default'});
}
export function deskCurrent(book:DeskBook):DeskProject {
  const project=book.projects.find(p=>p.id===book.active);
  if(!project) throw new Error('请先选择项目');
  return project;
}
export function deskParts(c:DeskCard) {
  const parts=c.parts.length?c.parts:[{start:0,end:c.duration,keep:true}];
  let end=0;
  for(const part of parts) {
    if(part.start<end || part.end<=part.start || part.end>c.duration+0.001) throw new Error('裁剪区间重叠或超出音频，请调整起止时间');
    end=part.end;
  }
  const kept=parts.filter(p=>p.keep);
  if(!kept.length) throw new Error('请至少保留一段音频');
  return kept;
}
export function deskDuration(card:DeskCard):number {
  return deskParts(card).reduce((n,r)=>n+r.end-r.start,0)/card.speed;
}
export function deskTrimSilence(card:DeskCard,start:number,end:number):DeskCard {
  const from=Math.max(0,Math.min(card.duration,start));
  const to=Math.max(from,Math.min(card.duration,end));
  if(to-from<0.02)return card;
  const source=card.parts.length?card.parts: [{start:0,end:card.duration,keep:true}];
  const parts=source.map(part=>({start:Math.max(part.start,from),end:Math.min(part.end,to),keep:part.keep}))
    .filter(part=>part.end-part.start>=0.02);
  if(!parts.some(part=>part.keep))return card;
  return {...card,parts};
}
export function deskWave(c:DeskCard,wave:number[]):number[] {
  const samples=deskParts(c).flatMap(r=>wave.slice(Math.floor(r.start/c.duration*wave.length),Math.ceil(r.end/c.duration*wave.length)));
  return c.reverse?samples.reverse():samples;
}
export function deskNext(cards:DeskCard[],card:DeskCard,manual?:1|-1):DeskCard|undefined {
  if(!manual){
    if(card.after==='stop')return;
    if(card.after==='loop')return card.disabled?undefined:card;
    if(card.after==='target')return cards.find(c=>c.id===card.target&&!c.disabled);
  }
  const group=cards.filter(c=>c.group===card.group);
  const index=group.findIndex(c=>c.id===card.id);
  if(index<0)return;
  return (manual===-1?group.slice(0,index).reverse():group.slice(index+1)).find(c=>!c.disabled);
}
export function deskOverlap(book:DeskBook,duration:number,wave:number[]):number {
  if(book.transition==='关闭')return 0;
  const span=Math.min(duration/2,book.fade);
  if(book.transition!=='智能过渡'||!wave.length||!span)return span;
  let best=Infinity,at=span;
  for(let i=0;i<wave.length;i++){
    const remaining=duration*(1-i/wave.length);
    if(remaining<0.5*span||remaining>Math.min(span*2,duration/2))continue;
    const energy=wave[i]!+Math.abs(remaining-span)/span*0.04;
    if(energy<best){best=energy;at=remaining;}
  }
  return at;
}
export function deskSearch(card:DeskCard,query:string):boolean {
  const term=query.trim().toLowerCase().replaceAll(' ','');
  const text=[card.name,card.tag,card.note].join('').toLowerCase().replaceAll(' ','');
  if(!term||text.includes(term))return true;
  const words=pinyin(card.name,{toneType:'none',type:'array'}).map(s=>s.toLowerCase());
  return words.join('').includes(term)||words.map(s=>s[0]).join('').includes(term);
}
export function deskTime(value:number):string {
  const s=Math.max(0,Math.floor(value));
  return [Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
}
// Calendar recurrence anchored to the original date. Invalid days (e.g. February 30) are skipped.
export function deskDue(task:DeskTask,from:number):number|null {
  if(!task.enabled||(task.limit>0&&task.done>=task.limit))return null;
  if(task.at>=from)return task.at;
  if(task.repeat==='一次')return null;
  if(task.repeat==='每分钟'||task.repeat==='每小时'){
    const delta=task.repeat==='每分钟'?60000:3600000;
    return task.at+Math.ceil((from-task.at)/delta)*delta;
  }
  const date=new Date(task.at),now=new Date(from);
  if(task.repeat==='每天'||task.repeat==='每周'){
    const day=date.getDay();
    date.setFullYear(now.getFullYear(),now.getMonth(),now.getDate());
    if(date.getTime()<from)date.setDate(date.getDate()+1);
    if(task.repeat==='每周')date.setDate(date.getDate()+(day-date.getDay()+7)%7);
    return date.getTime();
  }
  const day=date.getDate(),month=date.getMonth();
  for(let i=0;i<=8;i++){
    if(task.repeat==='每月')date.setFullYear(now.getFullYear(),now.getMonth()+i,day);
    else date.setFullYear(now.getFullYear()+i,month,day);
    if(date.getDate()===day&&date.getTime()>=from)return date.getTime();
  }
  return null;
}
export function deskTempo(wave:number[],seconds:number):number {
  const step=seconds/wave.length;
  if(!Number.isFinite(step)||step<=0)return 0;
  const attacks=wave.map((v,i)=>Math.max(0,v-(wave[i-1]??0)));
  let best=0,bpm=0;
  for(let n=30;n<=300;n+=0.1){
    const lag=60/n/step;
    if(lag<1)continue;
    let score=0;
    for(let i=Math.ceil(lag);i<wave.length;i++)score+=attacks[i]!*attacks[Math.round(i-lag)]!;
    score*=1-0.12*Math.abs(Math.log2(n/120));
    if(score>best){best=score;bpm=n;}
  }
  return Math.round(bpm*10)/10;
}
