import { editorPreviewPictureRequestSchema, type NativeObsPrepare, type EditorPreviewPictureRequest, type ObsProgramSnapshot } from '@tb/schema';
import type { NativeObsHost, PictureClockSource } from './native-obs-host';

type Pass = { sessionId: string; generation: number; itemId: string; positionMs: number; ready: boolean;
  prepare: NativeObsPrepare; latestRevision: number; pending: ObsProgramSnapshot | null };

/** The preview's audio element supplies positions. OBS plays the song through the same host as the program. */
export class EditorPreviewPicture {
  private pass: Pass | null = null;
  private generation = 0;
  private fault: string | null = null;
  private readonly source: PictureClockSource = {
    kind: 'preview', owner: '编辑器试听',
    now: () => {
      const pass = this.pass;
      return pass && { sessionId: pass.sessionId, generation: pass.generation, itemId: pass.itemId, positionMs: pass.positionMs, status: 'playing' };
    },
    changed: status => {
      if (status.sessionId !== this.pass?.sessionId) return;
      const issue = status.items?.find(item => item.state === 'failed' || item.state === 'limit' || item.state === 'not-aligned');
      this.fault = status.reason || status.fault || issue?.detail || null;
    }
  };

  constructor(private readonly host: Pick<NativeObsHost, 'prepare' | 'observe' | 'retarget' | 'stopSource' | 'closeSource'>,
    private readonly authorize: (request: NativeObsPrepare) => Promise<void>, private readonly checkShow: () => void) {}

  async control(value: unknown): Promise<string | null> {
    const request = editorPreviewPictureRequestSchema.parse(value);
    if (request.kind === 'start') return this.start(request);
    const pass = this.pass;
    if (!pass || pass.sessionId !== request.sessionId) return null;
    if (request.kind === 'stop') { await this.stop(); return null; }
    this.checkShow();
    const snapshot = request.snapshot;
    if (snapshot && (snapshot.projectId !== pass.prepare.snapshot.projectId || snapshot.item.id !== pass.itemId)) throw new Error('试听画面与正在播放的节目不一致');
    pass.positionMs = request.positionMs;
    if (pass.ready) this.observe(pass, request.seek);
    if (snapshot && snapshot.revision <= pass.latestRevision) return this.fault;
    if (snapshot) {
      pass.latestRevision = snapshot.revision;
      pass.pending = null;
      try { await this.authorize({ ...pass.prepare, snapshot }); }
      catch (error) { if (this.pass === pass && pass.latestRevision === snapshot.revision) throw error; return null; }
      if (this.pass !== pass || pass.latestRevision !== snapshot.revision) return null;
      this.checkShow();
      if (pass.ready) this.apply(pass, snapshot);
      else pass.pending = snapshot;
    }
    return this.fault;
  }

  private async start(request: Extract<EditorPreviewPictureRequest, { kind: 'start' }>): Promise<string | null> {
    const generation = ++this.generation;
    const previous = this.stop();
    const { version, sessionId, snapshot, projectPath, preciseSeeking } = request;
    const prepare = { version, sessionId, snapshot, projectPath, preciseSeeking, generation };
    const pass: Pass = { sessionId, generation, positionMs: request.positionMs, itemId: snapshot.item.id, ready: false, prepare,
      latestRevision: snapshot.revision, pending: null };
    this.pass = pass;
    this.fault = null;
    try {
      await previous;
      if (this.pass !== pass) return null;
      this.checkShow();
      await this.authorize(prepare);
      if (this.pass !== pass) return null;
      this.checkShow();
      await this.host.prepare(prepare, this.source);
      if (this.pass === pass) {
        pass.ready = true;
        if (pass.pending) { this.checkShow(); this.apply(pass, pass.pending); }
        this.observe(pass);
      }
      return this.pass === pass ? this.fault : null;
    } catch (error) {
      if (this.pass !== pass) return null;
      await this.stop();
      throw error;
    }
  }

  private apply(pass: Pass, snapshot: ObsProgramSnapshot): void {
    pass.pending = null;
    this.host.retarget({ version: 1, sessionId: pass.sessionId, revision: snapshot.revision, snapshot }, this.source);
  }

  private observe(pass: Pass, seek = false): void {
    this.host.observe({ sessionId: pass.sessionId, generation: pass.generation, itemId: pass.itemId, positionMs: pass.positionMs,
      source: 'preview', state: 'running', observedAtMs: Number(process.hrtime.bigint()) / 1e6, reason: null }, seek);
  }

  async stop(): Promise<void> {
    const pass = this.pass;
    this.pass = null;
    if (pass) await this.host.stopSource(this.source, pass.generation);
  }

  async close(): Promise<void> {
    this.pass = null;
    await this.host.closeSource(this.source);
  }
}
