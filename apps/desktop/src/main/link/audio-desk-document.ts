import { zipSync,strToU8 } from 'fflate';
import { deskDuration,deskTime } from '@tb/core/link';
import type { DeskProject } from '@tb/schema';

function sheet(rows:string[][]){
  const xml=(s:string)=>strToU8('<?xml version="1.0" encoding="UTF-8"?>'+s);
  const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const ns='http://schemas.openxmlformats.org/',sheetNS=ns+'spreadsheetml/2006/main',rel=ns+'officeDocument/2006/relationships';
  const link=(kind:string,path:string)=>xml('<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+kind+'" Target="'+path+'"/></Relationships>');
  return zipSync({
    '[Content_Types].xml':xml('<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels':link('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml':xml('<workbook xmlns="'+sheetNS+'" xmlns:r="'+rel+'"><sheets><sheet name="'+escape('节目单')+'" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':link('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml':xml('<worksheet xmlns="'+sheetNS+'"><cols><col min="1" max="1" width="7" customWidth="1"/><col min="2" max="7" width="24" customWidth="1"/></cols><sheetData>'+rows.map(row=>'<row>'+row.map(s=>'<c t="inlineStr"><is><t>'+escape(s)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>')
  });
}
export function deskDocument(p:DeskProject,id:string,format:'xlsx'|'script'|'txt'){
  const names=(ids:string[])=>ids.map(k=>p.cards.find(c=>c.id===k)?.name??'素材缺失').join('、');
  if(format==='script'){
    const date=new Date();
    const token=(text:string)=>text.replaceAll('{项目}',p.name).replaceAll('{日期}',date.toLocaleDateString('zh-CN')).replaceAll('{时间}',date.toLocaleTimeString('zh-CN'));
    return p.scripts.map(s=>['# '+s.name+' · '+s.template,token(s.body),...[...s.segments].sort((a,b)=>a.at-b.at).map(segment=>`[${deskTime(segment.at)}] ${token(segment.name)}\r\n${token(segment.body)}`),'舞台提示 '+token(s.prompt),'音频 '+names(s.cards)].join('\r\n')).join('\r\n\r\n');
  }
  const show=p.shows.find(s=>s.id===id);
  if(!show)throw new Error('请先选择节目单');
  const rows=[['序号','节目','负责人','时长','音频','话筒','备注'],...show.items.map((item,i)=>[
    String(i+1),item.name,item.owner,deskTime(item.duration||item.cards.reduce((sum,k)=>{
      const c=p.cards.find(a=>a.id===k);return sum+(c?deskDuration(c):0);
    },0)),names(item.cards),item.mics.map(k=>p.mics.find(m=>m.id===k)?.name??'缺少话筒').join('、'),item.note
  ])];
  return format==='xlsx'?sheet(rows):'\ufeff'+rows.map(row=>row.join('\t')).join('\r\n');
}
