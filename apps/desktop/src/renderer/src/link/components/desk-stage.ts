import type { DeskFrame, DeskLamp } from '@tb/core/link';

const vertex = `#version 300 es
void main(){vec2 v=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(v,0.,1.);}`;
const fragment = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec2 screen,stage;
uniform vec3 eye,forward,right,up;
uniform vec4 flags;
uniform int count;
uniform sampler2D lights;
out vec4 result;
vec4 row(int x,int y){return texelFetch(lights,ivec2(x,y),0);}
float maskBeam(vec2 p,vec4 blades,vec4 opt){
  float a=opt.x*6.283185;
  p=mat2(cos(a),-sin(a),sin(a),cos(a))*p;
  if(any(greaterThanEqual(vec4(p.y,p.x,-p.y,-p.x),1.-2.*blades)))return 0.;
  float r=length(p);
  float gobo=opt.y>.01?step(.36,fract(atan(p.y,p.x)*(.64+floor(opt.y*6.)*.318)+r*2.)):1.;
  return (1.-smoothstep(.78,1.,r))*gobo;
}
void main(){
  vec2 uv=(2.*gl_FragCoord.xy-screen)/screen.y;
  vec3 ray=normalize(forward*2.1+uv.x*right+uv.y*up);
  float floorT=ray.z<-.0001?-eye.z/ray.z:1000.;
  float wallT=ray.y>.0001?(stage.y-eye.y)/ray.y:1000.;
  float sideT=(sign(ray.x)*stage.x-eye.x)/(ray.x+.0000001);
  if(sideT<0. || (eye+ray*sideT).y < -stage.y)sideT=1000.;
  float t=min(floorT,min(sideT,wallT));
  vec3 hit=eye+t*ray;
  bool surface=t<999. && abs(hit.x)<=stage.x+.001 && hit.y>=-stage.y && hit.z<9.;
  bool floorHit=surface && t==floorT;
  vec3 col=surface?(floorHit?vec3(.027,.032,.045):vec3(.014,.018,.026)):vec3(.003,.004,.008);
  if(floorHit && flags.z>.5){
    vec2 grid=abs(fract(hit.xy+.5)-.5)/max(fwidth(hit.xy),vec2(.001));
    col+=.05*(1.-smoothstep(0.,1.,min(grid.x,grid.y)));
  }
  for(int i=0;i<count;i++){
    vec4 origin=row(0,i),dir=row(1,i),rgb=row(2,i),opt=row(4,i);
    vec3 o=origin.xyz,d=dir.xyz,delta=o-eye;
    float camera=dot(delta,ray);
    if(camera<0.)continue;
    float lens=length(delta-camera*ray)/origin.w;
    if(lens<1.6)col+=rgb.xyz*max(0.,1.-.64*lens)*3.;
    vec3 h=normalize(cross(d,abs(d.z)>.99?vec3(0,1,0):vec3(0,0,1)));
    vec3 v=cross(h,d);
    vec3 rel=hit-o;
    float dist=dot(rel,d);
    vec4 blades=row(3,i);
    if(surface && dist>0. && flags.y>.5){
      vec2 p=vec2(dot(rel,h),dot(rel,v))/(origin.w+dist*dir.w);
      float irradiance=maskBeam(p,blades,opt)*3.5/(1.+dist*dist*.018);
      col+=rgb.xyz*irradiance;
    }
    if(flags.x<.5)continue;
    // Closest approach to the optical axis, followed by integration across the lit chord.
    float rd=dot(ray,d),k=max(.001,1.-rd*rd);
    float nearT=clamp((camera-rd*dot(d,delta))/k,0.,t);
    vec3 m=nearT*ray-delta;
    float z=dot(m,d);
    float rad=origin.w+max(0.,z)*dir.w;
    float r=length(m-z*d);
    if(z<-.2 || z>28. || r>rad*1.25)continue;
    float chord=min(5.,rad/sqrt(k));
    float fog=0.;
    for(int j=-2;j<=2;j++){
      float sampleT=nearT+float(j)*chord*.39;
      vec3 q=sampleT*ray-delta;
      float along=dot(q,d);
      vec3 world=q+o;
      if(along<=0. || sampleT>t || world.z<0. || world.y>stage.y || abs(world.x)>stage.x)continue;
      vec2 p=vec2(dot(q,h),dot(q,v))/(origin.w+along*dir.w);
      fog+=maskBeam(p,blades,opt)*(.36+exp(-5.*dot(p,p)))/(1.+along*.32);
    }
    col+=rgb.xyz*fog*.13*min(2.,chord/rad);
  }
  result=vec4(pow(1.-exp(-col),vec3(.65)),1.);
}`;

type Vec = [number, number, number];
const dot = (v: Vec, w: Vec) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
const add = (v: Vec, w: Vec, k: number): Vec => [v[0] + w[0] * k, v[1] + w[1] * k, v[2] + w[2] * k];
const radians = Math.PI / 180;
export type DeskView = { yaw: number; elevation: number; distance: number; grid: boolean; beams: boolean; spots: boolean; labels: boolean };
export type StageData = { lamps: DeskFrame['lamps']; width: number; depth: number; ms: number };

export function deskAxis({ fixture: f, values: v, profile: p }: DeskLamp) {
  const pan = (f.yaw + (v.pan - .5) * p.panRange) * radians, tilt = (f.pitch + (v.tilt - .5) * p.tiltRange) * radians;
  const dir: Vec = [Math.sin(pan) * Math.sin(tilt), -Math.cos(pan) * Math.sin(tilt), (f.hanging ? -1 : 1) * Math.cos(tilt)];
  const axis: Vec = [Math.cos(pan), Math.sin(pan), 0];
  const mount: Vec = [f.x, f.y, f.z];
  const joint = add(mount, [0, 0, f.hanging ? -1 : 1], .26);
  return { dir, axis, mount, joint, lens: add(joint, dir, .19) };
}
type Project = (p: Vec) => { x: number; y: number; k: number; z: number };
function lensDetail(ctx: CanvasRenderingContext2D, project: Project, lamp: DeskLamp, axis: Vec, vertical: Vec, lens: Vec, dir: Vec, gain: number) {
  const { profile: p, values: v } = lamp;
  const moving = p.channels.some(ch => ch.attribute === 'pan');
  const blades = [v.bladeTop, v.bladeRight, v.bladeBottom, v.bladeLeft];
  const doors = !moving && !p.channels.some(ch => ch.attribute === 'white');
  const radius = p.aperture / 2, centre = project(lens);
  const point = (a: number, x: number, y: number, z: number) => project(add(add(add(lens, axis, radius * (Math.cos(a) * x - Math.sin(a) * y)),
    vertical, radius * (Math.sin(a) * x + Math.cos(a) * y)), dir, radius * z));
  if (!moving && !doors) {
    ctx.fillStyle = 'rgb(' + [v.red, v.green, v.blue].map(x => Math.round(50 + 205 * Math.sqrt(gain * x))).join(',') + ')';
    for (let i = -1; i < 6; i++) {
      const diode = point(i * Math.PI / 3, i < 0 ? 0 : .65, 0, .06);
      ctx.beginPath(); ctx.arc(diode.x, diode.y, Math.max(.65, radius * centre.k * .2), 0, Math.PI * 2); ctx.fill();
    }
  }
  for (let i = 0; i < 4; i++) {
    if (!doors && !blades[i]) continue;
    const angle = (doors ? 0 : v.rotation * Math.PI * 2) - i * Math.PI / 2;
    const edge = doors ? 1.9 : 1 - 2 * blades[i]!;
    const depth = doors ? 1.5 : .04;
    const points = [point(angle, -.85, 1, 0), point(angle, .85, 1, 0), point(angle, 1.1, edge, depth), point(angle, -1.1, edge, depth)];
    ctx.beginPath();
    for (const pt of points) ctx.lineTo(pt.x, pt.y);
    ctx.closePath(); ctx.fillStyle = '#1b202b'; ctx.fill();
    ctx.lineWidth = .65; ctx.strokeStyle = '#626b7a'; ctx.stroke();
  }
}

export function createDeskStage(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  const ctx = overlay.getContext('2d');
  if (!gl || !ctx) throw new Error('无法显示 3D 舞台，请启用显卡加速或切换到平面图');
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!; gl.shaderSource(shader, src); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('舞台着色器编译失败 ' + gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader); gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('舞台初始化失败 ' + gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const uniforms = new Map(['screen', 'stage', 'count', 'eye', 'right', 'up', 'forward', 'flags'].map(key => [key, gl.getUniformLocation(program, key)]));
  const loc = (key: string) => uniforms.get(key)!;
  const data = new Float32Array(20 * 512 * 4);
  function paint({ lamps, width, depth, ms }: StageData, view: DeskView) {
    if (!gl || !ctx) return;
    const w = overlay.clientWidth, h = overlay.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(1, Math.sqrt(5000000 / (w * h * Math.max(1, lamps.length))));
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
    ctx.clearRect(0, 0, w, h); gl.viewport(0, 0, cw, ch);
    const a = view.yaw * radians, b = view.elevation * radians;
    const forward: Vec = [-Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b), -Math.sin(b)];
    const right: Vec = [Math.cos(a), Math.sin(a), 0], up: Vec = [-Math.sin(a) * Math.sin(b), Math.cos(a) * Math.sin(b), Math.cos(b)];
    const eye = add([0, 0, 2.7], forward, -view.distance);
    gl.uniform3fv(loc('eye'), eye); gl.uniform3fv(loc('right'), right); gl.uniform3fv(loc('forward'), forward); gl.uniform3fv(loc('up'), up);
    gl.uniform2f(loc('stage'), width / 2, depth / 2); gl.uniform2f(loc('screen'), cw, ch);
    gl.uniform4f(loc('flags'), +view.beams, +view.spots, +view.grid, 0);
    const project = (p: Vec) => {
      const q = add(p, eye, -1), z = dot(q, forward), k = h * 1.05 / Math.max(.1, z);
      return { x: w / 2 + dot(q, right) * k, y: h / 2 - dot(q, up) * k, k, z };
    };
    let n = 0;
    const labels: { x: number; y: number; text: string }[] = [];
    for (const lamp of lamps) {
      const { dir, axis, mount, joint, lens } = deskAxis(lamp);
      const { fixture: f, values: v, profile: p } = lamp;
      const gain = v.strobe && (ms * (1 + v.strobe * 12) / 1000) % 1 > .5 ? 0 : v.brightness;
      const base = project(mount), pivot = project(joint), end = project(lens);
      if (end.z <= 0) continue;
      const side = project(add(joint, axis, .18));
      const line = (a: typeof base, b: typeof base, size: number, color: string) => {
        ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, size * end.k); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      };
      line(base, pivot, .17, '#323949'); line(pivot, side, .08, '#596274'); line(pivot, end, .26, '#222633');
      const radius = Math.max(1, end.k * p.aperture / 2);
      ctx.fillStyle = 'rgb(' + [v.red, v.green, v.blue].map(x => Math.round(35 + 220 * x * gain)).join(',') + ')';
      ctx.beginPath(); ctx.arc(end.x, end.y, radius, 0, Math.PI * 2); ctx.fill();
      const vertical: Vec = [-dir[2] * axis[1], dir[2] * axis[0], dir[0] * axis[1] - dir[1] * axis[0]];
      lensDetail(ctx, project, lamp, axis, vertical, lens, dir, gain);
      if (view.labels) {
        const x = Math.max(12, Math.min(w - 12, base.x));
        let y = Math.min(h - 8, base.y - 12);
        while (y > 12 && labels.some(l => Math.abs(l.x - x) < 25 && Math.abs(l.y - y) < 15)) y -= 16;
        if (base.x > 0 && base.x < w && base.y > 0 && base.y < h && y >= 12) {
          labels.push({ x, y, text: f.id });
          if (y < base.y - 13) {
            ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(x, y + 4);
            ctx.lineWidth = 1; ctx.strokeStyle = '#9aa7bf'; ctx.stroke();
          }
        }
      }
      if (!gain || v.bladeTop + v.bladeBottom >= 1 || v.bladeLeft + v.bladeRight >= 1) continue;
      const split = v.prism > .5;
      for (let i = 0; i < (split ? 4 : 1); i++) {
        const spread = split ? .14 : 0, ray = add(add(dir, axis, Math.cos(i * Math.PI / 2) * spread), vertical, Math.sin(i * Math.PI / 2) * spread);
        const strength = gain * (split ? .46 : 1);
        data.set([...lens, p.aperture / 2, ...ray.map(x => x / Math.hypot(...ray)), (.035 + .39 * v.zoom) * (split ? .55 : 1),
        v.red * strength, v.green * strength, v.blue * strength, 0, v.bladeTop, v.bladeRight, v.bladeBottom, v.bladeLeft, v.rotation, v.gobo, 0, 0], 20 * n++);
      }
    }
    ctx.textAlign = 'center';
    ctx.font = '12px Segoe UI';
    for (const { x, y, text } of labels) {
      ctx.fillStyle = '#111723'; ctx.fillRect(x - 11, y - 10, 22, 14);
      ctx.fillStyle = '#edf2fe'; ctx.fillText(text, x, y, 22);
    }
    gl.uniform1i(loc('count'), n);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 5, Math.max(1, n), 0, gl.RGBA, gl.FLOAT, data);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return { paint, close() { gl.deleteTexture(tex); gl.deleteProgram(program); } };
}
