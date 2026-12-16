import { groupPixel, pixelGroupSchema, pixelStageSchema, type PixelGroup, type PixelStage } from '@tb/schema';

type Channel = { offset: number; color: string; x: number; y: number; z: number };
type Fixture = { id: string; name: string; values: Record<string,string>; x: number; y: number; z: number;
  width: number; height: number; depth: number; channels: Channel[] };
const number = (s: string | undefined, defaultValue: number) => s === undefined ? defaultValue : Number(s);

function groupsFor(f: Fixture): PixelGroup[] {
  const {width:w,height:h,depth} = f;
  if (f.values.protocol_type === '1') throw new Error('DVI 屏幕需要指定视频输出');
  if (f.values.protocol_type && f.values.protocol_type !== '0') throw new Error('未知灯具协议');
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > 262144 || depth !== 1 || f.z !== 0) throw new Error('此灯具需要三维配灯');
  const count = w*h, stride = f.channels.length/count;
  if ((stride !== 3 && stride !== 4) || Number(f.values.dmx_channel_count ?? f.channels.length) !== f.channels.length) throw new Error('该灯具还有单独控制的功能，请手动配灯');
  const sorted = f.channels.sort((a,b) => a.offset - b.offset);
  const channels = sorted.slice(0,stride).map(c => c.color).join('');
  const rotate = number(f.values.rotation,0), flip = number(f.values.flipping,0);
  if (![0,1,2,3].includes(rotate) || ![0,1,2,3].includes(flip)) throw new Error('灯具方向无法识别');
  const positions = [];
  for (let k=0; k<count; k++) {
    const first = sorted[k*stride]!;
    for (let c=0;c<stride;c++) {
      const ch = sorted[k*stride+c]!;
      if (ch.offset !== k*stride+c || ch.color !== channels[c] || ch.x !== first.x || ch.y !== first.y || ch.z !== 0) throw new Error('灯具的颜色地址不连续，请手动配灯');
    }
    if (first.x < 0 || first.x >= w || first.y < 0 || first.y >= h) throw new Error('灯具像素坐标越界');
    const x = flip & 1 ? w-1-first.x : first.x, y = flip & 2 ? h-1-first.y : first.y;
    const xy = [[x,y],[h-1-y,x],[w-1-x,h-1-y],[y,w-1-x]][rotate]!;
    positions.push({x:f.x+xy[0]!,y:f.y+xy[1]!});
  }
  const base = pixelGroupSchema.parse({id:f.id + ':' + (f.values.fixture_id ?? '0'), name:f.name || 'DMX 灯具', port:1, universe:number(f.values.dmx_universe,0)+1,
    channel:number(f.values.dmx_channel,0)+1, channels, x:f.x,y:f.y,width:rotate%2?h:w,height:rotate%2?w:h,layout:'rows',reverse:false});
  if (base.channel + count * stride > 513) throw new Error('灯具跨域接线需要单独核对');
  for (const layout of ['rows','columns','snakeRows','snakeColumns'] as const) for (const reverse of [false,true]) {
    const g = {...base,layout,reverse};
    if (positions.every((p,i) => {const mapped=groupPixel(g,i); return p.x === mapped.x && p.y === mapped.y;})) return [g];
  }
  return positions.map((p,i) => ({...base,...p,id:base.id+'-'+i, width:1,height:1,channel:base.channel+i*stride}));
}

export class SetupPatchReader {
  private fixture: Fixture | undefined;
  private groups: PixelGroup[] = [];
  private omitted = new Map<string,number>();
  private size = {width:0,height:0};
  open(n: string,parent: string | undefined,a: Record<string,string>) {
    if (parent === 'virtual_matrix_preferences' && n === 'matrix_size') this.size = {width:Number(a.x),height:Number(a.y)};
    if (n === 'fixture' && parent === 'fixture_list') this.fixture = {id:a.fixture_uuid ?? '',name:'',values:{},width:1,height:1,depth:1,x:0,y:0,z:0,channels:[]};
    const f = this.fixture;
    if (!f) return;
    if (parent === 'fixture_settings' || parent === 'fixture_specification') {
      if (a.value !== undefined) f.values[n] = a.value;
      if ((n === 'display_name' || n === 'display_name_user') && a.value) f.name = a.value;
      if (n === 'position') {f.x = number(a.x,0); f.y=number(a.y,0); f.z=number(a.z,0);}
      if (n === 'pixel_count') {f.width=number(a.x,1); f.height=number(a.y,1); f.depth=number(a.z,1);}
      if (n === 'channel') {
        const color = /^(?:Color )?(Red|Green|Blue|White)$/i.exec(a.name || '')?.[1]?.[0]?.toUpperCase() ?? '?';
        f.channels.push({offset:number(a.number,0),color,x:number(a.x,0),y:number(a.y,0),z:number(a.z,0)});
      }
    }
  }
  close(n: string) {
    const f = this.fixture;
    if (n !== 'fixture' || !f) return;
    this.fixture = undefined;
    try {
      const groups = groupsFor(f);
      if (groups.length + this.groups.length > 512) throw new Error('超过舞台灯组上限');
      this.groups.push(...groups);
    } catch (reason) {
      const message = reason instanceof Error && reason.name !== 'ZodError' ? reason.message : '灯具位置或地址需核对';
      this.omitted.set(message,(this.omitted.get(message) ?? 0)+1);
    }
  }
  finish(notes: Set<string>): PixelStage | undefined {
    for (const [reason,count] of this.omitted) notes.add(count + ' 个灯具未配入：'+reason);
    if (!this.groups.length) return;
    const stage = pixelStageSchema.safeParse({width:Math.max(this.size.width,...this.groups.map(g=>g.x+g.width)),
      height:Math.max(this.size.height,...this.groups.map(g=>g.y+g.height)),groups:this.groups});
    if (stage.success) return stage.data;
    notes.add('配灯未应用：'+stage.error.issues[0]!.message); return;
  }
}
