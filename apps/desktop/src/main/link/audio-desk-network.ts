import { createServer,type Server,type IncomingMessage,type ServerResponse } from 'node:http';
import { createSocket,type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { createHmac,randomBytes,randomUUID,timingSafeEqual } from 'node:crypto';
import { createReadStream,createWriteStream } from 'node:fs';
import { join,extname,basename } from 'node:path';
import { rename,stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import qr from 'qrcode';
import { deskControlSchema,deskProjectSchema,deskResultSchema,type DeskBook,type DeskControl,type DeskProject } from '@tb/schema';
import { deskCurrent,deskTime } from '@tb/core/link';
import { deskFormats,type DeskMedia } from './audio-desk-media';
import type { DeskTransport } from './audio-desk-transport';
import { portableProject } from './audio-desk-workspace';
import deskPhone from './audio-desk-phone.html?raw';

const beat=z.object({id:z.uuid(),rank:z.number().int().min(1).max(99),port:z.number().int().positive().max(65535),
  time:z.number(),card:z.string().max(80),position:z.number().nonnegative(),playing:z.boolean()});
type Peer=z.infer<typeof beat>&{address:string};
const multicast='239.255.67.21', port=38437;
const privateIP=(a:string)=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(a);
const equal=(a:string,b:string)=>Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const signature=(s:string,key:string)=>createHmac('sha256',key).update(s).digest('hex');
const response=(res:ServerResponse,value:unknown)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
export class DeskNetwork {
  private server?:Server;
  private socket:Socket|null=null;
  private access='';
  private pin='';
  private clients=new Map<string,number>();
  private peers=new Map<string,Peer>();
  private rank=0;
  private id=randomUUID();
  private room='';
  private tcp=0;
  private leader:Peer|undefined;
  private since=0;
  private following=false;
  private failed='';
  backup='';
  link='';
  qr='';
  uploads:{id:string;name:string;path:string}[]=[];
  constructor(private deps:{book:()=>DeskBook;player:Pick<DeskTransport,'voices'|'muted'|'ducking'|'locked'|'standby'|'levels'|'play'|'control'|'stop'>;media:DeskMedia;address?:string;error:(error:unknown)=>void;control:(control:DeskControl)=>Promise<void>}){}
  get connections(){return [...this.clients.values()].filter(t=>Date.now()-t<4000).length;}
  get other(){return [...this.peers.values()].map(p=>p.rank+' 号 · '+p.address);}
  private async listen(address:string){
    if(this.server)return;
    const server=createServer((req,res)=>{
      void this.serve(req,res).catch((e:unknown)=>{
        this.deps.error(e);
        if(!res.headersSent)res.writeHead(400);
        res.end('请求失败，请在电脑查看详情');
      });
    });
    await new Promise<void>((resolve,reject)=>{
      server.once('error',reject);server.listen(0,address,resolve);
    });
    server.on('error',this.deps.error);
    const addr=server.address();
    if(!addr||typeof addr==='string')throw new Error('无法开启局域网服务');
    this.tcp=addr.port;this.server=server;
  }
  private shutdown(){
    if(!this.access&&!this.rank&&this.server){this.server.close();this.server.closeAllConnections();delete this.server;}
  }
  async mobile(enable:boolean,pin:string){
    this.access='';this.pin='';this.link='';this.qr='';this.clients.clear();
    if(!enable){this.shutdown();return;}
    const ip=this.deps.address??Object.values(networkInterfaces()).flat().find(n=>n?.family==='IPv4'&&!n.internal&&privateIP(n.address))?.address;
    if(!ip)throw new Error('没有找到局域网地址，请连接同一个路由器');
    await this.listen(ip);
    this.access=randomBytes(24).toString('hex');this.pin=encodeURIComponent(pin);
    this.link='http://'+ip+':'+this.tcp+'/#'+this.access;
    this.qr=await qr.toDataURL(this.link,{width:208});
  }
  private async serve(req:IncomingMessage,res:ServerResponse){
    const address=req.socket.remoteAddress??'',route=req.url??'';
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(!privateIP(address)){res.writeHead(403);res.end();return;}
    const book=this.deps.book(),p=deskCurrent(book),player=this.deps.player;
    if(this.rank&&req.method==='GET'&&route.startsWith('/mirror/')){
      const date=String(req.headers['x-desk-time']);
      if(!Number.isFinite(+date)||Math.abs(Date.now()-Number(date))>10000||!equal(signature(route+date,this.room),String(req.headers.authorization))){res.writeHead(403);res.end();return;}
      const files=this.deps.media.files.filter(f=>p.cards.some(c=>c.file===f.id));
      if(route==='/mirror/project')return response(res,{project:p,files});
      const file=files.find(f=>route==='/mirror/'+f.id);
      if(!file)throw new Error('热备缺少素材');
      await pipeline(createReadStream(this.deps.media.path(file.id)),res);return;
    }
    if(this.access&&route==='/'&&req.method==='GET'){
      res.setHeader('Content-Type','text/html;charset=utf-8');
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");
      res.end(deskPhone);return;
    }
    if(!this.access||!equal('Bearer '+this.access,String(req.headers.authorization))||!equal(this.pin,String(req.headers['x-desk-pin']??''))){
      res.writeHead(401);res.end();return;
    }
    this.clients.set(address,Date.now());
    if(route==='/state'&&req.method==='GET'){
      const v=player.voices.find(s=>s.slot==='main');
      const status=(v?(p.cards.find(c=>c.id===v.id)?.name??'')+' '+v.state+' '+deskTime(v.position):'已停止')+
        ' · '+book.volume+'%'+(player.muted?' 静音':'')+(player.ducking?' 闪避':'')+(player.locked?' 锁定':'');
      return response(res,{cards:p.cards.map(({id,group,name,disabled,after})=>({id,group,name,disabled,after})),groups:p.groups,scripts:p.scripts,current:v?.id,position:v?.position??0,duration:v?.duration??0,volume:book.volume,status});
    }
    if(req.method!=='POST'||player.locked){res.writeHead(403);res.end('请先在电脑解锁');return;}
    const length=Number(req.headers['content-length']);
    if(!Number.isSafeInteger(length)||length<1||length>(route==='/upload'?536870912:2048))throw new Error('文件太大，请改用电脑导入');
    if(route==='/control'){
      let text='';
      for await(const chunk of req)text+=String(chunk);
      const c=deskControlSchema.parse(JSON.parse(text));
      if(c.slot!=='main'||!['play','pause','resume','next','previous','stop','volume','mode','mute','duck'].includes(c.op))throw new Error('手机只能控制主播放');
      await this.deps.control(c);
    }else if(route==='/upload'){
      const name=basename(decodeURIComponent(String(req.headers['x-desk-name']))).slice(-180);
      const ext=extname(name).toLowerCase();
      if(!deskFormats.includes(ext.slice(1)))throw new Error('请选择音视频文件');
      const id=randomUUID(),path=join(this.deps.media.root,id+ext);
      await pipeline(req,createWriteStream(path,{flags:'wx'}));
      this.uploads.push({id,name,path});
    }else{res.writeHead(404);res.end();return;}
    response(res,true);
  }
  async join(rank:number,room:string){
    this.socket?.close();this.socket=null;this.peers.clear();this.leader=undefined;this.rank=0;this.room='';this.backup='';
    if(this.deps.player.standby)await this.deps.player.stop();
    this.deps.player.standby=false;this.failed='';
    if(!rank){this.shutdown();return;}
    if(room.length<12)throw new Error('两台电脑请输入相同的配对口令，至少 12 位');
    await this.listen(this.deps.address??'0.0.0.0');
    const socket=createSocket({type:'udp4',reuseAddr:true});
    socket.on('error',this.deps.error);
    socket.on('message',(b,info)=>{
      if(b.length>2048||!privateIP(info.address))return;
      const data=b.toString(),json=data.slice(64);
      if(!equal(data.slice(0,64),signature(json,room)))return;
      try{
        const p=beat.parse(JSON.parse(json));
        if(p.id!==this.id&&Math.abs(Date.now()-p.time)<3000)this.peers.set(p.id,{...p,address:info.address});
      }catch(e){this.deps.error(e);}
    });
    await new Promise<void>((resolve,reject)=>{socket.once('error',reject);socket.bind(port,resolve);});
    try{socket.addMembership(multicast);socket.setMulticastTTL(1);}catch(e){socket.close();throw e;}
    this.room=room;this.socket=socket;this.rank=rank;this.since=Date.now();
    this.backup='正在查找主机';this.deps.player.standby=rank>1;
  }
  async heartbeat(){
    if(!this.socket||!this.rank||this.following)return;
    const socket=this.socket;
    const time=Date.now(),player=this.deps.player,project=deskCurrent(this.deps.book()),v=player.voices.find(s=>s.slot==='main');
    const data=JSON.stringify({id:this.id,rank:this.rank,port:this.tcp,time,card:v?.id??'',position:v?.position??0,playing:v?.state==='播放中'});
    this.socket.send(signature(data,this.room)+data,port,multicast,e=>{if(e)this.deps.error(e);});
    for(const [id,p] of this.peers)if(time-p.time>2800)this.peers.delete(id);
    this.leader=[...this.peers.values()].filter(p=>p.rank<this.rank||(p.rank===this.rank&&p.id<this.id)).sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id))[0];
    const leader=this.leader;
    if(!leader&&time-this.since<3000&&this.rank>1)return;
    this.following=true;
    try{
      if(player.standby!==Boolean(leader)){
        player.standby=Boolean(leader);await player.levels();
      }
      if(this.socket!==socket)return;
      this.backup=leader?'热备 · '+leader.rank+' 号主机':'主控 · '+this.rank+' 号';
      if(!leader)return;
      if(!leader.playing){if(v)await player.stop('main');this.failed='';return;}
      const c=project.cards.find(card=>card.id===leader.card);
      if(!c){if(v)await player.stop('main');this.backup='缺少主机素材，请同步';return;}
      if(this.failed===c.id){this.backup='跟随失败，请检查声卡后重新配对';return;}
      try{
        if(v?.id!==c.id||v.state!=='播放中')await player.play(c,'main',leader.position);
        else if(Math.abs(v.position-leader.position)>2)await player.control({op:'seek',value:leader.position});
      }catch(e){this.failed=c.id;throw e;}
    }finally{this.following=false;}
  }
  async mirror():Promise<DeskProject>{
    const peer=this.leader;
    if(!peer)throw new Error('请先连接主机');
    const load=async(key:string)=>{
      const route='/mirror/'+key,date=String(Date.now());
      const r=await fetch('http://'+peer.address+':'+peer.port+route,{headers:{Authorization:signature(route+date,this.room),'X-Desk-Time':date},redirect:'error',signal:AbortSignal.timeout(120000)});
      if(!r.ok||!r.body)throw new Error('同步失败，请检查主机连接');
      return r;
    };
    const {project,files}=z.object({project:deskProjectSchema,files:deskResultSchema.shape.files.unwrap()}).parse(await (await load('project')).json());
    for(const file of files){
      if(this.deps.media.files.some(f=>f.id===file.id&&!f.missing))continue;
      const data=await load(file.id);
      const path=this.deps.media.path(file.id),temp=path+'.'+randomUUID()+'.part';
      await pipeline(data.body!,createWriteStream(temp,{flags:'wx'}));
      if((await stat(temp)).size!==file.size||file.size<=0)throw new Error('同步的音频不完整，请重新同步');
      await rename(temp,path);
      this.deps.media.files=this.deps.media.files.filter(f=>f.id!==file.id);
      this.deps.media.files.push({...file,missing:false});
    }
    await this.deps.media.index();
    this.failed='';
    return portableProject(project,'热备');
  }
}
