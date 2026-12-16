import { constants,createReadStream } from 'node:fs';
import { copyFile,lstat,mkdtemp,readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import { deskProjectSchema,deskResultSchema,type DeskProject } from '@tb/schema';
import { deskParts } from '@tb/core/link';
import type { DeskMedia } from './audio-desk-media';

const manifest=z.object({version:z.literal(1),project:deskProjectSchema,
  files:deskResultSchema.shape.files.unwrap(),hashes:z.record(z.uuid(),z.string().regex(/^[a-f0-9]{64}$/))});
const fileIds=(p:DeskProject)=>new Set([...p.cards,...p.tasks.map(t=>t.card)].flatMap(c=>c.file?[c.file]:[]));
type Progress=(message:string)=>void;

async function digest(path:string){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export function portableProject(p:DeskProject,mode:'热备'|'导入'){
  for(const t of p.tasks)t.enabled=false;
  if(mode==='热备')p.tasks=[];
  for(const c of [...p.cards,...p.tasks.map(t=>t.card)]){
    deskParts(c);
    c.systemKey='';c.mtc=false;c.outputs=[];c.clickOutputs=[];
  }
  for(const track of p.tracks)track.outputs=[];
  p.id=randomUUID();p.name=mode+' · '+p.name.slice(0,240);
  return p;
}

export async function packDesk(media:DeskMedia,project:DeskProject,parent:string,progress:Progress){
  const p=structuredClone(project),ids=fileIds(p);
  const files=media.files.filter(f=>ids.has(f.id));
  if(files.length!==ids.size)throw new Error('项目中有音频丢失，请先重新关联文件');
  const root=await mkdtemp(join(parent,'演出副本-'));
  const hashes:Record<string,string>={};
  for(const [i,f] of files.entries()){
    progress('备份音频 '+(i+1)+' / '+files.length+' · '+f.name);
    const target=join(root,f.id+'.pcm');
    await copyFile(media.path(f.id),target,constants.COPYFILE_EXCL);
    if((await lstat(target)).size!==f.size)throw new Error('备份的音频不完整 · '+f.name);
    hashes[f.id]=await digest(target);
  }
  await writeFile(join(root,'演出.json'),JSON.stringify(manifest.parse({version:1,project:p,files,hashes})),{flag:'wx'});
  return root;
}

export async function unpackDesk(media:DeskMedia,root:string,progress:Progress){
  const path=join(root,'演出.json');
  const info=await lstat(path);
  if(!info.isFile()||info.size>268435456)throw new Error('请选择包含演出副本的文件夹');
  const {project,files,hashes}=manifest.parse(JSON.parse(await readFile(path,'utf8')));
  const p=portableProject(project,'导入'),ids=fileIds(p);
  const renamed=new Map<string,string>();
  const added=[];
  for(const [i,file] of files.entries()){
    progress('核对音频 '+(i+1)+' / '+files.length+' · '+file.name);
    const source=join(root,file.id+'.pcm'),fileInfo=await lstat(source);
    if(!ids.has(file.id)||renamed.has(file.id)||!fileInfo.isFile()||fileInfo.size!==file.size||file.size<4||file.size%4)
      throw new Error('音频不完整，请检查演出副本 · '+file.name);
    const id=randomUUID(),target=media.path(id);
    await copyFile(source,target,constants.COPYFILE_EXCL);
    if(await digest(target)!==hashes[file.id])throw new Error('音频与备份时不同，请重新复制 · '+file.name);
    added.push({...file,id,missing:false});
    renamed.set(file.id,id);
  }
  if(renamed.size!==ids.size)throw new Error('演出副本缺少音频，请重新复制');
  for(const c of [...p.cards,...p.tasks.map(t=>t.card)])if(c.file)c.file=renamed.get(c.file)!;
  const previous=media.files;
  media.files=[...previous,...added];
  try{await media.index();}catch(e){media.files=previous;throw e;}
  return p;
}
