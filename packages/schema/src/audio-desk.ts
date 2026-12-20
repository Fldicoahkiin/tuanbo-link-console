import { z } from 'zod';

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const title = z.string().max(256);
const gain = z.number().min(0).max(300);
const seconds = z.number().min(0).max(86399);
const outputs = z.array(z.string().min(1).max(1024)).max(16);
const hotkey = z.string().max(80);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const mode = z.enum(['stop','loop','next','target']);
const cardIcon=z.enum(['音乐','视频','提示','广告','话筒','灯光','其他']);
const range = z.object({start:seconds,end:seconds,keep:z.boolean()}).strict();
const fadeAction = z.object({enabled:z.boolean(),duration:seconds.max(30)}).strict();
const defaultFadePolicy = {
  resume:{enabled:true,duration:0.1},
  pause:{enabled:true,duration:0.1},
  stop:{enabled:true,duration:0.12},
  mute:{enabled:false,duration:0.1},
  unmute:{enabled:false,duration:0.1}
} as const;
export const deskCardSchema = z.object({
  id:key, group:key, name:title, note:z.string().max(8000).default(''), file:z.uuid().nullable(), duration:seconds.positive(),
  color:color.default('#409cff'), icon:cardIcon.default('音乐'), tag:title.default(''), disabled:z.boolean().default(false), after:mode.default('stop'),
  target:z.string().max(80).default(''), speed:z.number().min(0.5).max(2).default(1), volume:gain.default(100),
  fadeIn:seconds.max(60).default(0), fadeOut:seconds.max(60).default(0), parts:z.array(range).max(200).default([]),
  reverse:z.boolean().default(false), channel:z.enum(['stereo','left','right','mono']).default('stereo'),
  outputs:outputs.default([]), mtc:z.boolean().default(false), offset:z.string().max(14).default('00:00:00:00'),
  bpm:z.number().min(30).max(300).default(120), beat:seconds.default(0), beats:z.number().int().min(1).max(16).default(4),
  click:z.boolean().default(false), clickVolume:gain.default(40), clickOutputs:outputs.default([]),
  tone:z.enum(['电子','木鱼','蜂鸣','方波','鼓边','牛铃']).default('电子'),
  hotkey:hotkey.default(''), playerKey:hotkey.default(''), systemKey:hotkey.default(''),
  fontSize:z.number().min(12).max(48).default(24), bold:z.boolean().default(false), align:z.enum(['left','center','right']).default('center')
}).strict();
export type DeskCard = z.infer<typeof deskCardSchema>;
const named = z.object({id:key,name:title});
export const deskTrackSchema = named.extend({bank:key,card:key,volume:gain.default(100),mute:z.boolean().default(false),
  loop:z.boolean().default(false),outputs:outputs.default([]),hotkey:hotkey.default('')});
const cue = named.extend({owner:title,duration:seconds,audio:z.boolean(),cards:z.array(key),mics:z.array(key),note:z.string().max(8000)});
const show = named.extend({items:z.array(cue)});
const scriptSegment=z.object({id:key,name:title,body:z.string().max(50000),at:seconds,done:z.boolean()}).strict();
const script = named.extend({body:z.string().max(50000),prompt:z.string().max(8000),cards:z.array(key),template:z.enum(['自定义','开场','转场','广告','收尾']).default('自定义'),segments:z.array(scriptSegment).max(500).default([])});
const task = z.object({id:key,card:deskCardSchema,at:z.number().int().positive(),repeat:z.enum(['一次','每分钟','每小时','每天','每周','每月','每年']),
  limit:z.number().int().nonnegative(),done:z.number().int().nonnegative(),force:z.boolean(),enabled:z.boolean(),skip:z.boolean()});
export type DeskTask = z.infer<typeof task>;
export const deskProjectSchema = named.extend({
  groups:z.array(named.extend({color,hotkey:hotkey.default('')})).min(1), cards:z.array(deskCardSchema).max(10000).default([]),
  tracks:z.array(deskTrackSchema).default([]), banks:z.array(named.extend({volume:gain,hotkey:hotkey.default('')})).min(1).default([{id:'mix',name:'现场',volume:100,hotkey:''}]),
  shows:z.array(show).min(1).default([{id:'show',name:'演出流程',items:[]}]), history:z.array(show).max(30).default([]),
  mics:z.array(named.extend({kind:title,note:title})).default([]), scripts:z.array(script).default([]), tasks:z.array(task).default([])
});
export type DeskProject = z.infer<typeof deskProjectSchema>;
export const deskBookSchema = z.object({
  version:z.literal(1).default(1), projects:z.array(deskProjectSchema).min(1), active:key,
  volume:gain.default(80), limit:z.union([z.literal(100),z.literal(300)]).default(100), duck:z.number().min(5).max(100).default(25),
  fade:z.number().min(0).max(30).default(3), transition:z.enum(['关闭','淡入淡出','智能过渡']).default('淡入淡出'),
  smooth:z.boolean().default(true),
  fadePolicy:z.object({resume:fadeAction,pause:fadeAction,stop:fadeAction,mute:fadeAction,unmute:fadeAction}).strict().default(defaultFadePolicy),
  trimSilence:z.boolean().default(false), outputs:outputs.default([]), devices:z.array(z.object({id:z.string().max(1024),name:title,color,delay:z.number().int().min(0).max(2000),icon:z.enum(['音箱','耳机','监听'])})).default([]),
  port:title.default(''),fps:z.enum(['24','25','29.97df','30']).default('25'),view:z.enum(['卡片','列表','紧凑','大字']).default('卡片'),
  number:z.string().max(24).default(''),start:z.number().int().nonnegative().default(1),digits:z.number().int().min(1).max(6).default(2),
  defaultAfter:mode.default('stop'),again:z.enum(['忽略','暂停','重播']).default('忽略'),
  alwaysOnTop:z.boolean().default(false),
  theme:z.string().max(32).default('深色'), accent:color.default('#409cff'), scale:z.number().min(0.75).max(2).default(1),columns:z.number().int().min(0).max(8).default(0),cardHeight:z.number().int().min(0).max(300).default(0),
  waveHeight:z.number().min(40).max(200).default(76),waveStyle:z.enum(['缎带','柱状','镜像','线条','填充','方块','双向','单向']).default('柱状'),
  clock:title.default('Consolas'),meters:z.array(title).max(4).default([]),keys:z.record(title,hotkey).default({}),
  showNote:z.boolean().default(true),showWave:z.boolean().default(true),showTime:z.boolean().default(true),guide:z.boolean().default(true),
  showIcon:z.boolean().default(true),showTag:z.boolean().default(true),statusColors:z.object({playing:color,paused:color,disabled:color}).strict().default({playing:'#41c8bd',paused:'#eab759',disabled:'#7e8795'})
}).strict().refine(b=>b.projects.some(p=>p.id===b.active),'请先选择一个项目');
export type DeskBook = z.infer<typeof deskBookSchema>;
const ids=z.array(key).max(10000);
export const deskControlSchema=z.object({op:z.enum(['play','playAll','pause','resume','stop','stopAll','previous','next','seek','mute','duck','volume','lock','mode','restart']),
  slot:key.default('main'),id:key.optional(),value:z.number().finite().optional(),mode:mode.optional()}).strict();
export type DeskControl = z.input<typeof deskControlSchema>;
export const deskRequestSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('open')}),
  z.object({kind:z.literal('save'),book:deskBookSchema}),
  z.object({kind:z.literal('control'),control:deskControlSchema}),
  z.object({kind:z.literal('import'),group:key,paths:z.array(z.string().max(4096)).max(1000),folder:z.boolean(),replace:key.optional()}),
  z.object({kind:z.literal('export'),ids,format:z.enum(['wav','mp3','ogg','flac']),small:z.boolean(),click:z.boolean()}),
  z.object({kind:z.literal('document'),id:key,format:z.enum(['txt','xlsx','script'])}),
  z.object({kind:z.literal('scan')}),
  z.object({kind:z.literal('balance'),ids}),
  z.object({kind:z.literal('midi'),test:z.boolean()}),
  z.object({kind:z.literal('record'),inputs:outputs.min(1),monitor:z.string().max(1024).optional(),levels:z.record(z.string(),gain).default({})}),
  z.object({kind:z.literal('finish'),group:key}),
  z.object({kind:z.literal('remote'),enable:z.boolean(),pin:z.string().max(64)}),
  z.object({kind:z.literal('backup'),rank:z.number().int().min(0).max(99),room:z.string().max(80)}),
  z.object({kind:z.literal('receive'),id:key,group:key}),
  z.object({kind:z.literal('mirror')}),
  z.object({kind:z.literal('workspace'),action:z.enum(['migrate','pack','unpack'])}),
  z.object({kind:z.literal('exit')})
]);
export type DeskRequest=z.input<typeof deskRequestSchema>;
const voice=z.object({slot:key,id:key,state:z.enum(['准备中','播放中','已暂停','已结束']),position:seconds,duration:seconds,
  peaks:z.array(z.number()),line:z.array(z.number()),spectrum:z.array(z.number()),mtc:z.number()});
export const deskLiveSchema=z.object({
  voices:z.array(voice),muted:z.boolean(),ducking:z.boolean(),locked:z.boolean(),recording:z.number(),monitoring:z.boolean().optional(),inputPeaks:z.record(z.string(),z.number()),message:z.string(),
  link:z.string(),qr:z.string(),uploads:z.array(named),backup:z.string(),peers:z.array(z.string()),clients:z.number(),busy:z.string()
});
export type DeskLive=z.infer<typeof deskLiveSchema>;
export const deskResultSchema=z.object({
  workspace:z.string().optional(),book:deskBookSchema.optional(),message:z.string().optional(),live:deskLiveSchema.optional(),
  files:z.array(z.object({id:z.uuid(),name:title,wave:z.array(z.number()),missing:z.boolean(),size:z.number(),bpm:z.number(),preview:z.string().max(512).optional()})).optional(),
  outputs:z.array(z.object({id:z.string(),name:z.string()})).optional(),inputs:z.array(z.object({id:z.string(),name:z.string()})).optional(),ports:z.array(title).optional()
});
export type DeskResult=z.infer<typeof deskResultSchema>;
