import { sacnMulticastAddress, pixelDestinationSchema, pixelStageSchema, type PixelStage, type PixelDestination } from '@tb/schema';

export type ImportedNetworkRoute = Pick<PixelDestination,'address'|'universe'|'universes'|'bindings'>;
export class SetupRouteReader {
  private readonly sacn: {source: number; output: number; address: string}[] = [];
  private device: Record<string,string> | undefined;
  private incompatibleRoute = false;
  constructor(private readonly sections: Set<string>) {}
  open(n: string, parent: string | undefined, a: Record<string,string>) {
    if (n === 'dmx_device' && parent === 'dmx_device_settings') this.device = {};
    if (this.device && a.value !== undefined && (parent === 'dmx_device' || parent === 'settings_streaming_acn')) this.device[n] = a.value;
  }
  close(n: string) {
    if (this.device && n === 'dmx_device') {
      if (this.device.activ === '1' && this.device.in_out === '0') {
        if (this.device.protocol === '10' && this.device.acn_enable === '1') {
          const raw = Number(this.device.acn_ip), source = Number(this.device.universe), output = Number(this.device.acn_universe_output) + 1;
          if (Number.isInteger(raw) && raw > 0 && raw <= 0xffffffff && Number.isInteger(source) && source > 0 &&
              Number.isInteger(output) && output >= 1 && output <= 63999 && Number(this.device.acn_priority ?? 100) === 100) {
            this.sacn.push({source, output, address: [0,8,16,24].map(shift => raw >>> shift & 255).join('.')});
          } else this.incompatibleRoute = true;
        } else this.sections.add('工程中的其他输出设备需在本机单独配置');
      }
      this.device = undefined;
    }
  }
  finish(stage: PixelStage | undefined): { stage: PixelStage | undefined; route?: ImportedNetworkRoute } {
    if (!this.sacn.length && !this.incompatibleRoute) return {stage};
    const ordered = this.sacn.sort((a,b) => a.source-b.source);
    const ranges: {first:number; address:string; universe:number; universes:number}[] = [];
    const seen = new Set<number>();
    for (const {source,output,address} of ordered) {
      if (seen.has(source)) this.incompatibleRoute=true;
      seen.add(source);
      const last=ranges.at(-1);
      const sameReceiver = last && (last.address===sacnMulticastAddress(last.universe) ? address===sacnMulticastAddress(output) : last.address===address);
      if (last && sameReceiver && source===last.first+last.universes && output===last.universe+last.universes) last.universes++;
      else ranges.push({first:source,address,universe:output,universes:1});
    }
    const first=ranges[0];
    if (!this.incompatibleRoute && first && ranges.length<=256 && ((first.first===1 && ranges.length===1) || stage)) {
      const bindings=ranges.slice(1).map((r,i)=>({port:i+2,address:r.address,universe:r.universe,universes:r.universes}));
      const route: ImportedNetworkRoute={address:first.address,universe:first.universe,universes:first.universes,...(bindings.length?{bindings}:{})};
      if (pixelDestinationSchema.safeParse({...route,cid:crypto.randomUUID()}).success) {
        if (!stage) return {stage,route};
        const groups=stage.groups.map(group=>{
          const index=ranges.findIndex(r=>group.universe>=r.first && group.universe<r.first+r.universes);
          return index<0?undefined:{...group,port:index+1,universe:group.universe-ranges[index]!.first+1};
        });
        const mapped=pixelStageSchema.safeParse({...stage,groups});
        if (mapped.success) return {stage:mapped.data,route};
      }
    }
    this.sections.add('输出域、接收器或优先级需要手动配置，配灯保留工程中的域号');
    return {stage};
  }
}
