import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const sizes: Record<string,number> = {
  '4l44-2D':29,'Bart-2D':41,'Bart-3D':44,'Bastl-2D':32,'Bastl-3D':24,'Matthias-2D':32,'Robert-2D':34,
  'Showcase-Cells':8,'Showcase-Chaser':26,'Showcase-Clouds':12,'Showcase-Counter':12,'Showcase-EQ-Spectrum':20,'Showcase-Kaleidoscope':21,
  'Showcase-Morse':6,'Showcase-Noise':11,'Showcase-SplitShapes':16,'Showcase-Water':11,'Stefan-2D':24,'Sven-2D':75,'Sven-3D':14
};
// Previous unsupported slots may improve, but working layers and slots must survive future changes.
const partial = new Set(['Bart-2D/2/2','Bart-2D/2/3','Bart-2D/2/12',...[32].map(i=>'Sven-2D/1/'+i),...[8,9,10,11,12,13,14].map(i=>'Sven-2D/2/'+i)]);
const skipped = new Set(['Bart-2D/1/22',...[31,33,34,35,37,38].map(i=>'Sven-2D/1/'+i),...[4,7,20,61].map(i=>'Sven-2D/2/'+i),'Sven-3D/2/61']);

test('官方 20 个工程逐格解码并按原矩阵渲染', async ({page})=>{
  const directory=process.env.MADRIX_SAMPLE_SETUPS ?? join(process.env.PUBLIC ?? 'C:/Users/Public','Documents/MADRIX5 Samples/setups');
  test.skip(!existsSync(directory),'本机未安装原厂示例');
  const entries=Object.keys(sizes);
  const bundle=await build({bundle:true,write:false,format:'esm',platform:'browser',
    stdin:{resolveDir:resolve('src/renderer/src/link/view-models'),contents:`
      import {readMadrixSetup} from './madrix-setup';
      import {pixelCueSchema} from '@tb/schema';
      import {renderPixelFrame} from '@tb/core/link';
      self.onmessage=async ({data})=>{try {
        const file=await (await fetch('/sample/'+data)).blob();
        const show=await readMadrixSetup(file), track={width:show.matrix?.width??32,height:show.matrix?.height??8,cues:[]};
        const pixels=new Uint8ClampedArray(track.width*track.height*4);
        self.postMessage(show.slots.map(slot=>{
          const scene=slot.scene??slot.partial;
          if(scene){
            const {sceneName,...paint}=scene;
            const cue=pixelCueSchema.parse({...paint,name:sceneName,id:'test',startMs:0,durationMs:4000});
            for(const ms of [0,233,1499])renderPixelFrame(track,cue,ms,pixels,undefined,ms===233?(show.matrix?.depth??1)-1:0);
          }
          return {bank:slot.bank+1,slot:slot.slot+1,complete:!!slot.scene,layers:scene?.layers?.length??0,total:slot.effects.length};
        }));
      }catch(e){self.postMessage(String(e))}};
    `}});
  await page.route('http://fixture.test/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/worker.js') await route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0]!.text});
    else if(url.pathname.startsWith('/sample/')) {
      const file=entries[Number(url.pathname.slice(8))];
      if(!file) throw new Error('未登记的样本');
      await route.fulfill({body:await readFile(join(directory,file+'.msz'))});
    } else await route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  });
  await page.goto('http://fixture.test/');
  for(const [i,name] of entries.entries()){
    const rows=await page.evaluate(index=>new Promise<{bank:number;slot:number;complete:boolean;layers:number;total:number}[]>((resolve,reject)=>{
      const worker=new Worker('/worker.js',{type:'module'});
      worker.onmessage=e=>{worker.terminate();if(Array.isArray(e.data))resolve(e.data);else reject(new Error(String(e.data)));};
      worker.onerror=e=>{worker.terminate();reject(new Error(e.message));};
      worker.postMessage(index);
    }),i);
    expect(rows,name).toHaveLength(sizes[name]!);
    for(const row of rows){
      const address=[name,row.bank,row.slot].join('/');
      if(!skipped.has(address))expect(row.layers,address).toBeGreaterThan(0);
      if(!partial.has(address)&&!skipped.has(address)){
        expect(row.complete,address).toBe(true);
        expect(row.layers,address).toBe(row.total);
      }
    }
  }
});

