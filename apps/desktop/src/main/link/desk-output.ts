import { isDeepStrictEqual } from 'node:util';
import { deskPatchIssue, renderDesk, type ShowGate } from '@tb/core/link';
import {
  dmxRequestSchema,
  type DeskRoute,
  type DmxLive,
  type DeskStatus,
  type DeskTrack,
  type PixelDestination,
  type LightingDesk
} from '@tb/schema';
import type { NativeProgramService } from './native-program-service';
import { openDeskTransport, type DeskTransport } from './desk-transport';

type Source = NonNullable<ReturnType<NativeProgramService['deskSource']>>;
type Run = {
  sessionId: string;
  rig: LightingDesk;
  rundown: Source['project']['rundown'];
  projectId: string;
  live: DmxLive;
  last?: { live: DmxLive; ms: number; track: DeskTrack | undefined };
  route: DeskRoute;
  transport: DeskTransport;
  timer?: NodeJS.Timeout;
  pending: Promise<void> | null;
  start: number;
  sequence: number;
};
// Undo and redo can change a song even when desk editing controls are disabled.
// Compare by song ID so changing titles or playlist order can never interrupt the show.
function tracksChanged(before: Run['rundown'], after: Run['rundown']) {
  if (before === after) return false;
  const previous = new Map(before.filter(item => item.deskTrack).map(item => [item.id, item.deskTrack]));
  for (const item of after) {
    if (!item.deskTrack) continue;
    const old = previous.get(item.id);
    if (!old || !isDeepStrictEqual(old, item.deskTrack)) return true;
    previous.delete(item.id);
  }
  return previous.size > 0;
}

export function validateDeskRoute(rig: LightingDesk, route: DeskRoute, pixel?: PixelDestination) {
  const issue = deskPatchIssue(rig, route.count);
  if (issue) throw new Error(issue);
  if (route.protocol === 'USB' || !pixel) return;
  for (const node of [pixel, ...(pixel.bindings ?? [])]) {
    if (route.host !== node.address || (route.protocol === 'Art-Net') !== (node.artNetAddress !== undefined)) continue;
    const first = node.artNetAddress ?? node.universe;
    if (first < route.start + route.count && route.start < first + node.universes)
      throw new Error('软件控台与灯箱占用了同一接收器的域，请分开设置');
  }
}
export class DeskOutput {
  private run: Run | null = null;
  private generation = 0;
  private command = 0;
  private monitorCommand = 0;
  private configuring = false;
  async withNodes<T>(operate: (check: () => void) => Promise<T>, authorize?: () => Promise<void>) {
    if (this.configuring) throw new Error('请等设备检查完成');
    if (this.run) throw new Error('请先停止软件控台输出');
    this.command++;
    const token = ++this.generation;
    const check = () => {
      if (token !== this.generation) throw new Error('软件控台已停止，本次设备操作已取消');
      const gate = this.deps.gate();
      if (gate.kind === 'wait') throw new Error(gate.message);
    };
    check();
    this.configuring = true;
    try {
      // Capture cancellation before authorization. Leaving the desk must also cancel a pending write.
      if (authorize) await authorize();
      await this.closing;
      check();
      return await operate(check);
    } finally {
      this.configuring = false;
    }
  }
  private closing: Promise<void> = Promise.resolve();
  private status: DeskStatus = { active: false, blackout: false, sent: 0, message: '离线预演', error: '' };
  constructor(
    private readonly deps: {
      read: () => Source | null;
      gate: () => ShowGate;
      pixel: () => Promise<PixelDestination | undefined>;
      log: (message: string, failed: boolean) => void;
      monitor: (open: boolean) => Promise<void>;
      open?: typeof openDeskTransport;
    }
  ) {}
  private fault(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.status = { ...this.status, active: false, message: '已停止输出', error: message };
    this.deps.log(message, true);
  }
  async control(value: unknown, authorize?: () => Promise<void>) {
    const request = dmxRequestSchema.parse(value);
    // Keep a slow license check from switching output on after a stop or blackout.
    const ordered = request.kind !== 'status' && request.kind !== 'monitor';
    const ticket = ordered ? ++this.command : this.command;
    const monitorTicket = request.kind === 'monitor' ? ++this.monitorCommand : undefined;
    if (authorize) await authorize();
    if (ordered && request.kind !== 'stop' && ticket !== this.command) {
      if (request.kind === 'check') throw new Error('本次自检已取消。');
      return { ...this.status };
    }
    switch (request.kind) {
      case 'status':
        break;
      case 'monitor':
        if (monitorTicket === this.monitorCommand) await this.deps.monitor(request.open);
        break;
      case 'mix':
        if (!this.run) throw new Error('软件控台已停止输出');
        this.run.live = request.live;
        this.status.blackout = request.live.blackout;
        break;
      case 'blackout':
        if (!this.run) this.generation++;
        if (this.run) {
          this.run.live = { ...this.run.live, blackout: true };
          this.status.blackout = true;
        }
        break;
      case 'stop':
        await this.stop();
        break;
      case 'start':
      case 'check': {
        if (this.configuring) throw new Error('请等设备检查完成');
        if (this.run) throw new Error('请先停止已有的输出');
        const token = ++this.generation;
        const current = () => {
          if (token !== this.generation) throw new Error('本次开启已取消');
          const gate = this.deps.gate();
          if (gate.kind === 'wait') throw new Error(gate.message);
          const source = this.deps.read();
          if (!source?.project.desk || source.project.playbackSource !== 'internal') throw new Error('请先用联动台播放模式保存配灯，等工程准备好后再试');
          return source;
        };
        current();
        await this.closing;
        const pixel = await this.deps.pixel();
        const { route } = request;
        const check = () => {
          const source = current();
          if (
            source.project.projectId !== request.projectId ||
            source.version.revision !== request.revision ||
            source.version.sessionId !== request.sessionId
          )
            throw new Error('后台还没有收到这版配灯，请稍后再开启');
          validateDeskRoute(source.project.desk!, route, pixel);
          return source;
        };
        check();
        const transport = await (this.deps.open ?? openDeskTransport)(route, (error) => {
          if (token === this.generation) {
            this.fault(error);
            void this.stop(false);
          }
        });
        try {
          const source = check();
          if (request.kind === 'check') {
            this.status = { active: false, sent: 0, blackout: false, message: '配灯与本机接口检查通过，未发送灯光', error: '' };
            transport.close();
            break;
          }
          const run: Run = {
            projectId: request.projectId,
            sessionId: request.sessionId,
            live: request.live,
            rig: source.project.desk!,
            rundown: source.project.rundown,
            route,
            transport,
            start: performance.now(),
            sequence: 0,
            pending: null
          };
          this.run = run;
          this.status = { active: true, blackout: run.live.blackout, sent: 0, message: '等待本机发送', error: '' };
          this.deps.log(
            '开启软件控台 ' +
              route.protocol +
              ' ' +
              (route.protocol === 'USB' ? route.port : route.host) +
              ' 域 ' +
              route.start +
              ' 共 ' +
              route.count,
            false
          );
          this.tick(run);
          await run.pending;
        } catch (error) {
          transport.close();
          throw error;
        }
        break;
      }
    }
    return { ...this.status };
  }
  private tick(run: Run) {
    if (this.run !== run) return;
    const started = performance.now();
    run.pending = (async () => {
      const source = this.deps.read();
      if (
        !source ||
        source.project.playbackSource !== 'internal' ||
        source.version.sessionId !== run.sessionId ||
        source.project.projectId !== run.projectId ||
        tracksChanged(run.rundown, source.project.rundown) ||
        !isDeepStrictEqual(source.project.desk, run.rig)
      ) {
        this.fault('工程已切换或软件控台的配灯、编排有变化，请重新检查后开启');
        void this.stop();
        return;
      }
      run.rig = source.project.desk!;
      run.rundown = source.project.rundown;
      const { state, project } = source;
      const playing = state.status === 'playing' || state.status === 'paused';
      const track = playing ? project.rundown.find((s) => s.id === state.itemId)?.deskTrack : undefined;
      const ms = run.live.follow && playing ? state.positionMs : performance.timeOrigin + started;
      const frame = renderDesk(run.rig, run.live, ms, track);
      run.last = { live: run.live, ms, track };
      await run.transport.send(frame.universes);
      if (this.run !== run) return;
      this.status.sent++;
      this.status.message = '本机已发送，灯具响应待确认';
      const period = 1000 / run.route.hz;
      run.sequence = Math.max(run.sequence + 1, Math.floor((performance.now() - run.start) / period) + 1);
      run.timer = setTimeout(() => this.tick(run), Math.max(1, run.start + run.sequence * period - performance.now()));
    })().catch((error) => {
      if (this.run === run) {
        this.fault(error);
        void this.stop(false);
      } else this.deps.log(String(error), true);
    });
  }
  stop(black = true) {
    this.command++;
    this.generation++;
    const run = this.run;
    if (!run) return this.closing;
    this.run = null;
    clearTimeout(run.timer);
    this.status.active = false;
    this.closing = (async () => {
      try {
        await run.pending;
        if (black && run.last) {
          const { live, ms, track } = run.last;
          const frame = renderDesk(run.rig, { ...live, blackout: true }, ms, track).universes;
          await run.transport.send(frame);
          if (run.route.protocol === 'sACN') for (let i = 0; i < 3; i++) await run.transport.send(frame, true);
          this.status.message = '已发送黑场并停止输出';
          this.deps.log(this.status.message, false);
        }
      } catch (error) {
        this.fault(error);
      } finally {
        run.transport.close();
      }
    })();
    return this.closing;
  }
}
