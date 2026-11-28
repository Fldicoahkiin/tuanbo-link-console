import type { MusicLook, StageInventory } from '@tb/schema';
import { musicRig, type MusicLightingScore } from './music-lighting';
import { fixturePath } from './music-stage-shapes';
import { stageEffectForm } from './stage-effect-forms';
import { stageCueLibrary, type StageCueLayer, type StageColor, type BeatPattern, type StageFamily } from './stage-cue-library';

type Lamp = ReturnType<typeof musicRig>[number];
const colors: Record<StageColor, readonly [number,number,number]> = {
  白:[100,100,100], 冰蓝:[18,62,100], 琥珀:[100,46,7], 紫:[55,15,100], 青:[8,90,75], 玫红:[100,14,45],
};
const paths: Record<StageCueLayer['shape'], { look: MusicLook; form: number; fixed?: number }> = {
  定扇:{look:'成排光浪',form:0}, 齐列:{look:'平行光幕',form:2,fixed:0},
  开扇:{look:'扇面开合',form:1}, 剪刀:{look:'剪刀交叉',form:1}, 菱框:{look:'菱形框架',form:1},
  纵深:{look:'纵深光廊',form:2}, 圆轨:{look:'圆环绕行',form:1}, 八字:{look:'双轴八字',form:1},
  斜线:{look:'平行光幕',form:4}, 抱心:{look:'扇面开合',form:1,fixed:0.75},
};
function selected(mask: StageCueLayer['mask'], ring: number, pair: number) {
  switch(mask) {
    case '全排': return true;
    case '两翼': return ring >= 0.45;
    case '内圈': return ring <= 0.58;
    case '外框': return ring >= 0.72;
    case '隔列': return pair % 2 === 0;
    case '中轴': return ring <= 0.27;
    case '双门': return ring >= 0.32 && ring <= 0.76;
  }
}
type Cue = typeof stageCueLibrary[number];
// Period and peak offset in musical beats. A single executor keeps the lines locked.
const rhythm: Record<BeatPattern,Record<StageFamily,readonly [number,number]>> = {
  对答:{光束:[4,0],响尾蛇:[1,0],龙卷风:[2,1]},
  接力:{光束:[4,0],响尾蛇:[2,0.5],龙卷风:[1,0]},
  反拍:{光束:[2,0],响尾蛇:[1,0.5],龙卷风:[4,1]},
  齐落:{光束:[2,0],响尾蛇:[1,0],龙卷风:[4,0]},
};
// Delay the crest along a drawn line. Paired columns are counted from the same
// outside edge on both wings. A scissor pair always travels as a single stroke.
function lineDelay(cue: Cue, lamp: Lamp) {
  switch (cue.line) {
    case '两翼汇中': return (1-lamp.ring)*0.62;
    case '中心开屏': return lamp.ring*0.62;
    case '顶落地起': return lamp.low ? 0.5+lamp.ring*0.16 : (1-lamp.ring)*0.16;
    case '隔列穿插': return ((lamp.pair+Number(lamp.low))%2)*0.5;
    case '内外套门': return lamp.ring<0.30 ? 0 : lamp.ring<0.68 ? 0.25 : 0.5;
    case '双股对剪': {
      const edge = Math.min(lamp.column,lamp.columns-1-lamp.column);
      return ((Math.floor(edge/2)+Number(lamp.low))%2)*0.5;
    }
  }
}
function intensity(layer: StageCueLayer, lamp: Lamp, phase: number, cue: Cue) {
  const offset = layer.dim === '展开' ? -lamp.ring*0.54 : layer.dim === '收心' ? lamp.ring*0.54
    : layer.dim === '交替' ? lamp.pair % 2 / 2 : 0;
  // The beams trace the line, the coloured rows reply using their own written
  // direction. In a unison hit the colour rows share a crest on beat one.
  const contour = lamp.role==='beam';
  const lane = contour ? -lineDelay(cue,lamp) :
    cue.pattern === '齐落' ? 0 : layer.offset + offset;
  const weight = (1+Math.cos(2*Math.PI*(phase+lane)))/2;
  const floor = layer.dim === '常亮' ? (contour ? 0.16 : 0.55)
    : layer.dim === '呼吸' ? 0.31 : layer.heads ? 0.18 : layer.row.startsWith('蛇') ? 0.24 : 0.07;
  return Math.round(layer.level * (floor+(1-floor)*weight));
}

function bladePhase(shape: NonNullable<StageCueLayer['heads']>, blade: number, count: number) {
  const x = count>1 ? blade/(count-1) : 0.5;
  switch (shape) {
    case '五指开扇': return -Math.abs(2*x-1)*0.5;
    case '展冠': return Math.abs(2*x-1)*0.5;
    case '对剪': return (blade%2)*0.5;
    case '旋叶': return blade/count;
    case '风柱': return 0;
  }
}

export function compileStageCue(inventory: StageInventory, number: number, bpm: number): MusicLightingScore {
  const cue = stageCueLibrary.find(c=>c.number===number);
  if (!cue) throw new Error('请选择效果页中的一个 Cue。');
  const fixtures = new Map(inventory.fixtures.map(f=>[f.id,f]));
  const lamps = musicRig(inventory).filter(l=>{
    const type=fixtures.get(l.id)!.type;
    return (l.role==='beam' && /BL[_ ]Spot295/i.test(type)) ||
      (l.role==='snake' && /rattlesnake|811-A407/i.test(type)) ||
      (l.role==='floor' && /\bTB5\b/i.test(type));
  }), count = 24;
  const presets = new Map(inventory.presets.map(p=>[p.name,p.channels ?? []]));
  const frames = Array.from({length:count},()=>lamps.map(()=>0));
  const motion: MusicLightingScore['motion'] = frames.map(()=>[]);
  const rgb: MusicLightingScore['colors'] = frames.map(()=>[]);
  const strips: MusicLightingScore['strips'] = [];
  const masterDimmers: NonNullable<MusicLightingScore['masterDimmers']> = [];
  const dimmerBeats: Record<number,number> = {};
  const headDimmers: NonNullable<MusicLightingScore['headDimmers']> = new Map();
  const answerIds = new Set<number>();
  const dimBank = cue.section==='调光 Dimmer', colorBank = cue.section==='颜色 Color';
  for (const layer of cue.layers) {
    const role = layer.heads ? 'floor' : layer.row.startsWith('蛇') ? 'snake' : 'beam';
    const family = role==='floor' ? '龙卷风' : role==='snake' ? '响尾蛇' : '光束';
    const lead = cue.lead===family;
    const [period,delay] = rhythm[cue.pattern][family];
    const beats = period;
    const low = layer.row === '蛇地' || layer.row === '地束' || layer.row === '龙卷风';
    const part = role==='beam' ? (low ? 1 : 0) : role==='snake' ? 2 : 3;
    const peak = cue.drawing.peaks[part]/8;
    const row = lamps.filter(l=>l.role===role && l.low===low);
    const shape = paths[lead && role==='snake' ? '纵深' : layer.shape];
    const members = row.flatMap(lamp=>{
      // Keep whole scissors together. Select and reflect their midpoint as one unit.
      const right = lamp.column >= lamp.columns/2;
      const edge = Math.min(lamp.column,lamp.columns-1-lamp.column);
      const step = (edge % 2 === 0 ? 1 : -1) * (right ? -1 : 1);
      const adjacent = row.find(l=>l.rowIndex===lamp.rowIndex && l.column === lamp.column+step);
      let aim = lamp, ring = lamp.ring;
      if (layer.shape === '剪刀') {
        if (!adjacent || lamp.x*adjacent.x<=0) return [];
        ring = (lamp.ring+adjacent.ring)/2;
        aim = {...lamp,partnerDelta:fixtures.get(adjacent.id)!.position!.x-fixtures.get(lamp.id)!.position!.x};
      }
      if (!selected(layer.mask,ring,lamp.pair) || (role==='snake' && !low && lamp.ring===1 && lamp.columns>4)) return [];
      const f = fixtures.get(lamp.id)!;
      const peers=row.filter(l=>l.rowIndex===lamp.rowIndex).map(l=>fixtures.get(l.id)!.position!.x);
      const left=Math.min(...peers), rightEdge=Math.max(...peers);
      const drawing = role==='beam' ? {mark:low ? cue.drawing.floor : cue.drawing.top,
        center:(left+rightEdge)/2,halfWidth:Math.max(0.35,(rightEdge-left)/2)} : undefined;
      const channels = fixturePath(f,aim,shape.look,{group:lead && role==='snake' ? 0 : 1,
        movingFan:lead,form:shape.form,accent:0,...(drawing && {drawing,move:cue.move}),...(layer.heads && {heads:layer.heads})},
        count,presets,inventory.frontCamera,drawing ? undefined : shape.fixed);
      return channels ? [{lamp,f,channels,neighbor:adjacent?.column}] : [];
    });
    const complete = members.filter(({lamp,neighbor})=>{
      const hasColumn = (column:number) => members.some(m=>m.lamp.rowIndex===lamp.rowIndex && m.lamp.column===column);
      return hasColumn(lamp.columns-1-lamp.column) && (layer.shape!=='剪刀' ||
        (neighbor!==undefined && hasColumn(neighbor) && hasColumn(lamp.columns-1-neighbor)));
    });
    if (!complete.length) throw new Error(cue.name+'的'+layer.row+'缺少可避开 Front 镜头的完整灯组。');
    for (const {lamp,f,channels} of complete) {
      const index = lamps.indexOf(lamp);
      if (!lead) answerIds.add(f.id);
      // A sustained row carries the silhouette for the whole phrase; the other
      // dimmers articulate subdivisions. RGB fixtures have a separate phrase envelope.
      const dimPeriod = dimBank && lead ? (cue.pulse==='碎拍' ? 0.5 : cue.pulse==='呼吸' ? 4 : 1)
        : role==='beam' && (low || layer.dim==='常亮') ? cue.beats : beats;
      dimmerBeats[f.id] = dimPeriod;
      const stageTracks = channels.map(ch=>{
        const axis = f.motionAxes!.find(a=>a.attribute===ch.attribute && a.instance===ch.instance)!;
        const lo = Math.min(...ch.values), hi = Math.max(...ch.values), center = (lo+hi)/2;
        const limit = ch.attribute==='PAN' ? 11 : 7;
        const gain = Math.min(1,2*limit*axis.unitsPerDegree/(hi-lo || 1));
        const pose = ch.values[Math.round((0.125+layer.offset)*count)%count]!;
        return {...ch,values:ch.values.map(v=>lead ? center+(v-center)*gain : pose)};
      });
      const body = frames.map((frame,k)=>{
        const accent = role==='beam' ? peak*cue.beats/dimPeriod : delay/period;
        const value = intensity(layer,lamp,k/count-accent,cue);
        frame[index] = value;
        const sample = (k+count-Math.round(peak*count))%count;
        for (const {id,instance,attribute,values} of stageTracks) motion[k]!.push({id,instance,attribute,value:values[sample]!});
        return value;
      });
      if (f.rgbInstances?.length) {
        const ink=colors[layer.color];
        const other = cue.colorFlow==='暖漂' ? colors.琥珀 : cue.colorFlow==='冷漂' ? colors.青
          : layer.color==='玫红' || layer.color==='紫' ? colors.冰蓝 : colors.玫红;
        rgb.forEach((frame,k)=>{
          const turn=k/count-peak-lamp.ring*0.18;
          const mix=(1+Math.cos(2*Math.PI*turn))/2;
          const tint=(channel:0|1|2)=>{
            if(cue.colorFlow==='色环') return 14+86*(1+Math.cos(2*Math.PI*(turn+channel/3)))/2;
            if(colorBank){
              if(cue.colorFlow==='暖漂') return [100,50+35*mix,20*mix][channel]!;
              if(cue.colorFlow==='冷漂') return [55+30*mix,80+18*mix,100][channel]!;
              return [8+92*mix,3,100-92*mix][channel]!;
            }
            return ink[channel]*mix+other[channel]*(1-mix)*0.82;
          };
          frame.push({id:f.id,rgb:[tint(0),tint(1),tint(2)]});
        });
      }
      if (layer.heads) {
        const heads = [...new Set(channels.map(ch=>ch.instance ?? 1))].sort((a,b)=>a-b);
        const shape = layer.heads;
        headDimmers.set(f.id,new Map(heads.map((instance,i)=>{
          const ordered = lamp.x<0 ? i : heads.length-1-i;
          const offset = cue.pattern==='齐落' ? 0 : bladePhase(shape,ordered,heads.length);
          return [instance,body.map((_,k)=>intensity(layer,lamp,k/count-delay/period+offset,cue))];
        })));
        const master = f.dimmerInstances?.filter(i=>!f.rgbInstances?.some(c=>c.instance===i) &&
          !channels.some(ch=>(ch.instance ?? 1)===i));
        if (master?.length===1) masterDimmers.push({id:f.id,instance:master[0]!});
      }
      // Accent rows use the articulated main beam. Fixed pixels and the wide edge stay dark.
      if (role==='snake' && f.stripPixels?.length) strips.push({
        id:f.id, body, bodyOnly:true, cells:f.stripPixels.map(instance=>({instance,values:Array<number>(count).fill(0)})),
      });
    }
  }
  return {ids:lamps.map(l=>l.id),frames,motion,colors:rgb,strips,masterDimmers,headDimmers,dimmerBeats,bpm,
    form:stageEffectForm(cue.pulse,cue.move,cue.colorFlow,dimBank),answerIds,
    colorBeats:colorBank && cue.colorFlow==='交警' ? 1 : colorBank && cue.colorFlow==='双色' ? 2 : cue.beats,
    cycleBeats:cue.beats,intervalMs:Math.round(60000/bpm)};
}

