import type { MusicLook, StageFixture, StagePoint, StageInventory } from '@tb/schema';
import type { AxisMove, Footprint, TornadoShape } from './stage-cue-library';

export type ShapeCue = { group: number; form: number; accent: number; heads?: TornadoShape; movingFan?: boolean;
  drawing?: { mark:Footprint; halfWidth:number; center:number }; move?:AxisMove;
};
export type RowLamp = {
  x: number; ring: number; pair: number; low: boolean; role: string;
  column: number; columns: number; partnerDelta: number;
};
type Head = 'spot' | 'bar' | 'cell';
type AngleRange = { low: number; high: number };
const rad = Math.PI / 180;
const turn = 2 * Math.PI;

function headOf(f: StageFixture): Head | undefined {
  if (/BL[_ ]Spot295/i.test(f.type)) return 'spot';
  if (/rattlesnake|811-A407|pixel 1060/i.test(f.type)) return 'bar';
  if (/\bTB5\b/i.test(f.type)) return 'cell';
  return undefined;
}
function rotate(p: StagePoint, r: StagePoint, inverse: boolean) {
  let { x, y, z } = p;
  const sign = inverse ? -rad : rad;
  for (const axis of inverse ? ['z','y','x'] as const : ['x','y','z'] as const) {
    const angle = sign * r[axis], c = Math.cos(angle), s = Math.sin(angle);
    if (axis === 'x') [y,z] = [y*c-z*s, y*s+z*c];
    else if (axis === 'y') [x,z] = [x*c+z*s, -x*s+z*c];
    else [x,y] = [x*c-y*s, x*s+y*c];
  }
  return { x,y,z };
}

// Reference points are in the current Show's stage coordinates (metres).
export const apronMarks = [
  { name: 'TBL Apron L', x: -2.5 },
  { name: 'TBL Apron C', x: 0 },
  { name: 'TBL Apron R', x: 2.5 },
] as const;
const apronY = -2.6;
function toApron(origin: StagePoint, low: boolean, targetX: number) {
  return { x: targetX - origin.x, y: apronY - origin.y, z: (low ? 4.8 : 0.12) - origin.z };
}

// Endpoints are drawn in Front's picture plane, relative to the physical row.
// Interpolate on the stage, then solve the local motor angles for each fixture.
function projectedMark(mark: Footprint, l: RowLamp, travel: number) {
  const wing = Math.sign(l.x), edge = Math.min(l.column,l.columns-1-l.column);
  switch(mark) {
    case '直': return l.x + wing*(0.04+0.18*travel);
    case '扇': return l.x*(1.92+0.58*travel);
    case '针': return l.x*(0.07+0.28*travel);
    case '门': return wing*(0.80+0.20*travel)+0.13*l.x;
    case '叉': return -l.x*(0.55+0.45*travel);
    case '窗': return wing*1.08-l.x*(0.86+0.32*travel);
    case '折': return l.x+wing*(edge%2===0 ? 1 : -1)*(0.36+0.34*travel);
    case '拱': return wing*(0.20+0.30*travel)+l.x*Math.abs(l.x)*0.32;
    case '翼': return wing*(0.52+0.36*travel)+l.x*1.12;
    case '轨': return l.x*1.12;
  }
}
function direction(look: MusicLook, c: ShapeCue, l: RowLamp, origin: StagePoint, phase: number, camera?: StagePoint) {
  const v = toApron(origin, l.low, origin.x);
  if (l.role === 'snake') {
    // One rotary axis serves the whole strip. Both decks form even planes;
    // the travelling light is drawn by its pixels in their physical order.
    const depth = l.low ? 0.59 : 0.68;
    const drift = look === '纵深光廊' ? (c.group===0 ? 0.24 : 0.12) * Math.sin(turn * phase) : 0;
    return { x:0, y:-Math.abs(v.z) * (depth + drift), z:v.z };
  }
  const gain = [0.72, 1, 0.85, 1.17][c.accent]!;
  const width = gain * (0.85 + c.form * 0.14);
  const side = Math.sign(l.x), deck = l.low ? -1 : 1;
  const angle = turn * phase + (l.low && c.group === 3 ? Math.PI : 0) + (c.accent === 2 ? 0.32 * l.ring : 0);
  const swing = Math.sin(angle);
  if (c.drawing && camera && l.role==='beam') {
    const {mark,center,halfWidth}=c.drawing;
    const travel = c.move ? 0 : Math.cos(turn*phase);
    const depth = l.low ? 0.90 : 0.60;
    const rake = mark==='拱' ? 0.15*(1-l.ring) : 0;
    v.y = -Math.abs(v.z)*(depth+rake);
    const scale = (origin.y+v.y-camera.y)/(origin.y-camera.y);
    const x = center+halfWidth*projectedMark(mark,l,travel);
    v.x=camera.x+(x-camera.x)*scale-origin.x;
    return v;
  }
  switch (look) {
    case '平行光幕':
      v.x += (c.form - 2) * 0.17 + (c.form % 2 ? deck : 1) * width * swing;
      break;
    case '扇面开合':
      v.x = -origin.x + l.x * (0.35 + (1 + (c.form === 3 ? deck : 1) * swing) * (1.75 + width));
      break;
    case '剪刀交叉':
      // Both rays reach their pair's midpoint at the same fraction of the throw.
      v.x += l.partnerDelta * (0.22 + (1.24 + width * 0.44) * swing);
      break;
    case '菱形框架': {
      // Inner and outer beam on each wing meet at a shared waist halfway down.
      const waist = side * (0.85 + 0.17 * c.form + 0.51 * gain * swing);
      v.x = 2 * (waist - origin.x);
      break;
    }
    case '纵深光廊':
      v.x += l.x * (l.low ? -0.8 : 1.15) * width * (1 + 0.70 * swing);
      v.y += 0.95 * gain * Math.cos(angle + (l.low ? c.form * Math.PI / 4 : 0));
      break;
    case '圆环绕行':
    case '双轴八字':
      v.x += 0.46 * l.x;
      v.y += 1.05;
      break;
    case '成排光浪': {
      // Front reference: the ceiling rays descend in a fan, with a second,
      // steeper fan rising from the floor. Light travels through stationary shafts.
      const spread = [1, 0.92, 0.85, 1.05, 0.78][c.form]! * [1, 0.94, 1.06, 1.12][c.accent]!;
      const height = Math.abs(v.z);
      const throwHeight = height - (l.role === 'beam' ? 0.282 : 0);
      v.x = throwHeight * (l.low ? 0.96 : 0.64) * spread * l.x;
      if (c.movingFan) v.x += throwHeight * 0.22 * l.x * swing;
      v.y = -throwHeight * (l.low ? 1.17 : 0.58);
      break;
    }
  }
  if (camera && l.role === 'beam' && !l.low && look !== '成排光浪' && origin.y > camera.y) {
    // When Front is low and close to the truss, land the moving pattern nearer
    // the stage. Keep room for off-centre rays before certifying their full sweep.
    const elevation = Math.atan2(origin.z-camera.z,origin.y-camera.y);
    const reserve = (look === '圆环绕行' || look === '双轴八字' ? 35 : 24)*rad;
    if (elevation > 0 && elevation < Math.PI/2 - reserve)
      v.y = Math.max(v.y,-0.82*Math.abs(v.z)/Math.tan(elevation+reserve));
  }
  if (camera && (look === '平行光幕' || look === '剪刀交叉') && origin.y > camera.y) {
    // Perspective makes world-parallel shafts spread apart towards the Front lens.
    // Aim their footprints at the same apparent column spacing as their sources.
    const perspective = (origin.y + v.y - camera.y) / (origin.y - camera.y);
    v.x += (origin.x - camera.x) * (perspective - 1);
  }
  if (l.role === 'pixel') v.y *= 0.50;
  return v;
}

function angles(head: Head, v: StagePoint, instance: number) {
  const { x,y,z } = v;
  if (head === 'spot') return { pan: Math.atan2(-x,y)/rad, tilt: Math.atan2(Math.hypot(x,y),-z-0.282)/rad };
  if (head === 'bar') return { pan: 0, tilt: Math.atan2(y,-z)/rad };
  return { pan: Math.atan2(x - (0.4-0.1*(instance-1)),Math.hypot(y,z-0.042)-0.048)/rad,
    tilt: Math.atan2(y,-(z-0.042))/rad };
}

function ray(head: Head, pan: number, tilt: number) {
  const p = pan * rad, t = tilt * rad;
  if (head === 'spot') return { x: -Math.sin(p)*Math.sin(t), y: Math.cos(p)*Math.sin(t), z: -Math.cos(t) };
  if (head === 'bar') return { x: 0, y: Math.sin(t), z: -Math.cos(t) };
  return { x: Math.sin(p), y: Math.cos(p)*Math.sin(t), z: -Math.cos(p)*Math.cos(t) };
}

export function songBeamDirection(f: StageFixture, pan: number | undefined, tilt: number | undefined) {
  const head = headOf(f);
  if (!head || !f.rotation || tilt === undefined) return undefined;
  const degrees = (attribute: 'PAN'|'TILT', value: number | undefined) => {
    const axis = f.motionAxes?.find(a=>a.attribute===attribute && (a.instance ?? 1)===1);
    return axis && value !== undefined ? (value-(axis.low+axis.high)/2)/axis.unitsPerDegree : 0;
  };
  return rotate(ray(head,degrees('PAN',pan),degrees('TILT',tilt)),f.rotation,false);
}

// TB5 has five independently tilting heads interleaved with the wide rings.
// These are local Pan/Tilt degrees for the floor-mounted row in the current rig.
function tornadoPose(shape: TornadoShape, head: number, total: number, lamp: RowLamp, phase: number) {
  const blade = total === 1 ? 0 : 1 - 2*head/(total-1);
  const side = Math.sign(lamp.x) || 1;
  const angle = turn*phase, sine = Math.sin(angle);
  switch (shape) {
    case '五指开扇': return { pan:blade*(13+10*sine), tilt:-31+3*Math.cos(angle) };
    case '展冠': return { pan:blade*(15+8*sine)-5*lamp.x, tilt:-24-11*Math.abs(blade)+5*sine };
    case '对剪': return { pan:blade*3+(head%2 ? -1 : 1)*side*16*sine, tilt:-30+4*blade*Math.cos(angle) };
    case '风柱': return { pan:-6*lamp.x, tilt:-31+10*Math.sin(angle+lamp.ring*0.8) };
    case '旋叶': {
      const a = angle+head*turn/total;
      return { pan:side*16*Math.sin(a), tilt:-31+10*Math.cos(a) };
    }
  }
}

/** Certify the whole independent native Pan/Tilt rectangle, including between samples.
 * A half cell in each rotary axis bounds the angular distance to the nearest grid point. */
function clearsFront(head: Head, rotation: StagePoint, low: boolean, p: AngleRange, t: AngleRange, origin: StagePoint, cone: number, camera?: StagePoint) {
  const np = Math.max(1,Math.ceil((p.high-p.low)/5)), nt = Math.max(1,Math.ceil((t.high-t.low)/5));
  const margin = (2 + (p.high-p.low)/(2*np) + (t.high-t.low)/(2*nt)) * rad;
  const sight = camera && { x:camera.x-origin.x, y:camera.y-origin.y, z:camera.z-origin.z };
  const distance = sight ? Math.hypot(sight.x,sight.y,sight.z) : 0;
  // Cover both the optical centre offset and the swept native interpolation envelope.
  const lensLimit = Math.cos(cone*rad + margin + Math.asin(Math.min(1, 0.6/Math.max(distance,0.6))));
  for (let i=0; i<=np; i++) for (let j=0; j<=nt; j++) {
    const v = rotate(ray(head,p.low+(p.high-p.low)*i/np,t.low+(t.high-t.low)*j/nt),rotation,false);
    if (sight && (v.x*sight.x + v.y*sight.y + v.z*sight.z) >= distance*lensLimit) return false;
    if (-v.y < Math.sin(margin) || (low ? v.z : -v.z) + 1e-12 < Math.sin(18*rad + margin)) return false;
  }
  return true;
}

type PresetChannels = NonNullable<StageInventory['presets'][number]['channels']>;
export function stripClearsCamera(f: StageFixture, camera?: StagePoint) {
  if (!f.rotation || !f.position || !camera || !f.stripPixels?.length) return false;
  const fixed = { low:0, high:0 };
  const angles = f.stripPixels.map(i=>f.optics?.find(o=>o.instance===i)?.angle);
  if (angles.some(a=>a===undefined)) return false;
  // In this profile the LED instances have their own fixed mounting rotation.
  // The optical-centre allowance in clearsFront also covers their ±0.264 m offset.
  return clearsFront('bar', f.rotation, f.position.z < 2, fixed, fixed, f.position,
    Math.max(12,...angles.map(a=>a!/2+5)), camera);
}
export function markChannels(f: StageFixture, targetX: number): PresetChannels {
  const head = headOf(f);
  if (!head || !f.position || !f.rotation || !f.motionAxes) return [];
  const low = f.position.z < 2;
  const v = rotate(toApron(f.position, low, targetX), f.rotation, true);
  return f.motionAxes.flatMap(a => {
    const pose = angles(head, v, a.instance ?? 1);
    const degrees = a.attribute === 'PAN' ? pose.pan : pose.tilt;
    const value = (a.low + a.high) / 2 + degrees * a.unitsPerDegree;
    return value < a.low || value > a.high ? [] : [{ id: f.id, instance: a.instance, attribute: a.attribute, value }];
  });
}

export function fixturePath(f: StageFixture, lamp: RowLamp, look: MusicLook, c: ShapeCue, count: number, presets: Map<string, PresetChannels>, camera?: StagePoint, fixedPhase?: number) {
  const head = headOf(f), rotation = f.rotation;
  if (!head || !rotation || !f.position || !f.motionAxes?.length) return undefined;
  const offsets = Array.from({length:count}, (_,i) => direction(look,c,lamp,f.position!,fixedPhase ?? i/count,camera));
  const samples = offsets.map(v => rotate(v,rotation,true));
  const marks = apronMarks.map(mark => ({ x:mark.x, stored:presets.get(mark.name), nominal:markChannels(f,mark.x) }));
  const instances = new Set(f.motionAxes.map(a=>a.instance ?? 1));
  const headOrder = [...instances].sort((a,b)=>a-b);
  const channels = [];
  for (const instance of instances) {
    const group = f.motionAxes.filter(a=>(a.instance ?? 1)===instance);
    if (!group.some(a=>a.attribute==='TILT') || (head!=='bar' && !group.some(a=>a.attribute==='PAN'))) return undefined;
    const orbit = head !== 'bar' && (c.drawing ? c.drawing.mark==='轨' : look === '圆环绕行' || look === '双轴八字');
    const poses = samples.map((s,i)=>{
      if (head === 'cell' && c.heads) return tornadoPose(c.heads,headOrder.indexOf(instance),headOrder.length,lamp,i/count);
      const pose = angles(head,s,instance);
      if (head==='spot' && c.move) {
        const a=turn*i/count, side=Math.sign(lamp.x) || 1;
        const sin=Math.sin(a), cos=Math.cos(a);
        const pan=c.move==='纵摆' || c.move==='点头' ? 0 : 9*sin;
        const tilt=c.move==='横摆' ? 0 : c.move==='八字' ? 5*Math.sin(2*a)
          : c.move==='点头' ? 3*Math.sin(2*a) : c.move==='圆轨' || c.move==='方轨' ? 6*cos : 6*sin;
        return {pan:pose.pan+pan*side,tilt:pose.tilt+tilt};
      }
      if (head === 'spot' && !c.drawing && look === '成排光浪' && Math.abs(pose.pan) > 90) {
        return { pan: pose.pan - Math.sign(pose.pan) * 180, tilt: -pose.tilt };
      }
      if (!orbit) return pose;
      // Write the two tracks in the desk's own axes. A figure eight must keep a
      // complete pair of Tilt cycles for each Pan cycle after native encoding.
      const scale = [0.76,1,0.89,1.13][c.accent]!;
      const side = c.form % 2 === 0 ? 1 : Math.sign(lamp.x) || 1;
      const t = turn*i/count*(c.form === 3 && lamp.low ? -1 : 1) + (c.group === 3 ? lamp.pair % 2 * Math.PI / 2 : 0);
      const pan = side * scale * (head === 'spot' ? 15 + 2*c.form : 8 + c.form) * Math.sin(t);
      const tilt = scale * (6 + 0.7*c.form) * (look === '双轴八字' ? Math.sin(2*t) : Math.cos(t));
      return {pan:pose.pan+pan, tilt:pose.tilt+tilt};
    });
    const bounds = { PAN: {low:0,high:0}, TILT: {low:0,high:0} };
    for (const a of group) {
      if (a.unitsPerDegree <= 0) return undefined;
      const center = (a.low+a.high)/2;
      const matches = (ch: PresetChannels[number]) => ch.id === f.id && ch.attribute === a.attribute && (ch.instance ?? 1) === instance;
      const correction = marks.map(mark => {
        const actual = mark.stored?.find(matches), computed = mark.nominal.find(matches);
        return actual && computed ? actual.value - computed.value : 0;
      });
      const values = poses.map((pose,i) => {
        const x = f.position!.x + offsets[i]!.x, left = x <= 0 ? 0 : 1;
        const mix = Math.max(0, Math.min(1, (x - marks[left]!.x) / (marks[left+1]!.x - marks[left]!.x)));
        const delta = correction[left]! * (1-mix) + correction[left+1]! * mix;
        const value = center + (a.attribute === 'PAN' ? pose.pan : pose.tilt) * a.unitsPerDegree + delta;
        return Number(Math.max(a.low,Math.min(a.high,value)).toFixed(4));
      });
      bounds[a.attribute] = { low:(Math.min(...values)-center)/a.unitsPerDegree, high:(Math.max(...values)-center)/a.unitsPerDegree };
      channels.push({ id:f.id,instance:a.instance,attribute:a.attribute,values });
    }
    const beamAngle = f.optics?.find(o => o.instance === instance)?.angle ?? (head === 'bar' ? 35 : 1);
    if (!clearsFront(head,rotation,lamp.low,bounds.PAN,bounds.TILT,f.position,Math.max(12,beamAngle/2+5),camera)) return undefined;
  }
  return channels;
}

