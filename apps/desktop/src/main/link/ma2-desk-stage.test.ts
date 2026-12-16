import { beforeEach, expect, it, vi } from 'vitest';
import { deskStageRequestSchema, deskStageSnapshotSchema } from '@tb/schema';
import { Ma2NetworkManager } from './ma2-network-manager';

const state = vi.hoisted(() => ({
  log: [] as string[], connections: [] as string[], closed: [] as string[], changed: false, noGroups: false
}));
vi.mock('./atomic-file', () => ({ writeFileAtomically: () => Promise.resolve() }));
vi.mock('./ma2-telnet', async original => ({
  ...await original<typeof import('./ma2-telnet')>(),
  Ma2Telnet: class {
    state = 'disconnected';
    private file = Buffer.alloc(0);
    private reads = 0;
    constructor(private target: { host: string }) {}
    connect() {
      state.connections.push(this.target.host);
      this.state = 'connected';
      return Promise.resolve('3.7.0.5');
    }
    disconnect() {
      state.closed.push(this.target.host);
      this.state = 'disconnected';
    }
    command(line: string, parse: (s: string) => string | null, before?: () => void) {
      const match = (text: string) => Promise.resolve(parse(text));
      before?.();
      state.log.push(line);
      const local = this.target.host === '127.0.0.1';
      const show = local ? '模型' : '现场';
      const identity = /TBLINK_SHOWCHECK_[a-f0-9]+/.exec(line)?.[0];
      if (identity) {
        const name = this.reads++ && state.changed ? '已切换' : show;
        return match(identity + ':H' + Buffer.from(name).toString('hex') + ',H67,H332e372e302e35\r\n');
      }
      const key = /TBLINK_CUE_[a-f0-9]+:/.exec(line)?.[0];
      if (key && line.includes('os.remove(')) return match(key + 'OK:done\r\n');
      if (key && line.includes('Export ')) {
        const group = line.includes('Export Group');
        if (group && state.noGroups) return match(key + 'OK:missing\r\n');
        const body = group ? '<Group name="顶灯" index="2"><Subfixtures><Subfixture fix_id="51"/></Subfixtures></Group>'
          : '<Fixture name="LED" fixture_id="51"><FixtureType name="RGB"/><AbsolutePosition><Location x="' +
            (local ? 6 : 1) + '" y="1" z="4"/></AbsolutePosition><SubFixture index="0"><Patch><Address>151</Address></Patch></SubFixture></Fixture>';
        this.file = Buffer.from('<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA"><Info showfile="' + show + '"/>' + body + '</MA>');
        return match(key + 'OK:' + this.file.length + '\r\n');
      }
      const token = /TBSONG_[a-f0-9]+/.exec(line)?.[0];
      if (!token) throw new Error('非预期的控台操作 ' + line);
      let data = '';
      for (let i = 0; i < this.file.length; i += 256)
        data += token + (i / 256).toString(16).padStart(4, '0') + ':DATA:' + this.file.subarray(i, i + 256).toString('hex') + '\r\n';
      return match(data);
    }
  }
}));
const local = { host: '127.0.0.1', port: 30000, monitorPort: 30001, username: 'lighting', autoConnect: false };
const physical = { ...local, host: '192.0.2.8' };
const service = { readDeskStage: vi.fn(() => Promise.reject(new Error('仅应在本机连接调用'))) };
const allow = () => undefined;
const setup = () => new Ma2NetworkManager(process.cwd(), {
  hasCredential: () => Promise.resolve(false), saveCredential: () => Promise.resolve(),
  loadCredential: () => Promise.reject(new Error('本例未保存密码'))
});
beforeEach(() => {
  state.log.length = state.connections.length = state.closed.length = 0;
  state.changed = state.noGroups = false;
  service.readDeskStage.mockClear();
});

it('复用当前 MA2 连接，只临时登录本机模型，核对两边的 Show，灯组取自控台', async () => {
  const manager = setup();
  try {
    await manager.save({ settings: local });
    await manager.save({ settings: physical });
    const status = await manager.connect();
    expect(state.log).toEqual([]);
    const result = deskStageSnapshotSchema.parse(await manager.readDeskStage('matched', service, allow));
    expect(result.station).toEqual({ host: physical.host, connection: status.connection });
    expect(result.show).toBe('现场');
    expect(result.model?.show).toBe('模型');
    expect(result.model?.fixtures[0]?.position?.x).toBe(6);
    expect(result.inventory.fixtures[0]?.position?.x).toBe(1);
    expect(result.inventory.candidates[0]?.name).toBe('顶灯');
    expect(state.connections).toEqual([physical.host, local.host]);
    expect(state.closed).toEqual([local.host]);
    expect(state.log.filter(s => s.includes('Export Group'))).toHaveLength(1);
    expect(state.log.filter(s => s.includes('os.remove('))).toHaveLength(3);
    expect(state.log.join(' ')).not.toMatch(/SelectDrive|Store |Delete |SaveShow|LoadShow|Import |Camera|Highlight|Sequence|Preset/);
    expect(manager.status().connection).toBe(status.connection);
    expect(service.readDeskStage).not.toHaveBeenCalled();
  } finally { manager.disconnect(); }
});

it('没有本机配置不代用其他舞台，单读实体控台仍可用，缺灯组明确提示', async () => {
  const manager = setup();
  try {
    await manager.save({ settings: physical });
    await manager.connect();
    await expect(manager.readDeskStage('matched', service, allow)).rejects.toThrow('本机 onPC');
    expect(state.log).toEqual([]);
    state.noGroups = true;
    const result = await manager.readDeskStage('connected', service, allow);
    expect(result.model).toBeUndefined();
    expect(result.inventory.warnings.join('')).toContain('未导出灯组');
    expect(state.connections).toEqual([physical.host]);
    expect(deskStageRequestSchema.safeParse({ kind: 'matched', host: 'other' }).success).toBe(false);
  } finally { manager.disconnect(); }
});

it('读取中切 Show 或离开软件控台均不返回半套数据，清理自己的临时文件', async () => {
  const manager = setup();
  try {
    await manager.save({ settings: physical });
    await manager.connect();
    state.changed = true;
    await expect(manager.readDeskStage('connected', service, allow)).rejects.toThrow('Show');
    state.changed = false;
    state.log.length = 0;
    await expect(manager.readDeskStage('connected', service, () => {
      if (state.log.some(l => l.includes('Export Fixture'))) throw new Error('离开');
    })).rejects.toThrow('离开');
    expect(state.log.join('')).not.toContain('Export Group');
    expect(state.log.at(-1)).toContain('os.remove(');
  } finally { manager.disconnect(); }
});

it('本机连接仍走原来的本机导出，不把同一台 onPC 当作两台设备', async () => {
  const manager = setup();
  try {
    await manager.save({ settings: local });
    await manager.connect();
    await expect(manager.readDeskStage('matched', service, allow)).rejects.toThrow('实体控台');
    await expect(manager.readDeskStage('connected', service, allow)).rejects.toThrow('仅应在本机连接调用');
    expect(service.readDeskStage).toHaveBeenCalledOnce();
  } finally { manager.disconnect(); }
});
