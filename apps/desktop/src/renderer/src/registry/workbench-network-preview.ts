import { workbenchNetworkActions, type LightingNetworkAction } from '@tb/core/link';
import { ma2NetworkStatusSchema, type LightingDocument, type Ma2NetworkTarget } from '@tb/schema';

/** The workbench's local audio clock owns this cursor. Nothing is scheduled ahead of the music. */
export class WorkbenchNetworkPreview {
  private next = 0;
  private session = crypto.randomUUID();
  private sending = false;
  private closed = false;
  private constructor(private readonly actions: LightingNetworkAction[], private readonly network: Ma2NetworkTarget,
    private readonly generation: number, private readonly fail: (error: unknown) => void) {}

  static async open(document: LightingDocument, fail: (error: unknown) => void): Promise<WorkbenchNetworkPreview | null> {
    const actions = workbenchNetworkActions(document);
    if (!actions.length) return null;
    const [connection, audition] = await Promise.all([
      window.tbLink.getMa2NetworkStatus(), window.tbLink.controlMa2Audition({ version: 1, action: 'status' })
    ]);
    const status = ma2NetworkStatusSchema.parse(connection);
    if (status.state !== 'connected' || !status.settings) throw new Error(status.error || '请到设备设置连接 MA2 网络，再播放 Cue');
    if (audition.phase === 'stopping') throw new Error('控台正在停止试听，请稍后再播放 Cue');
    const { host, port, monitorPort, username } = status.settings;
    return new WorkbenchNetworkPreview(actions, { host, port, monitorPort, username }, audition.generation, fail);
  }

  locate(positionMs: number): void {
    this.cancelPending();
    const first = this.actions.findIndex(entry => entry.atMs >= positionMs);
    this.next = first < 0 ? this.actions.length : first;
  }

  tick(positionMs: number): void {
    const entry = this.actions[this.next];
    if (this.closed || this.sending || !entry || entry.atMs > positionMs) return;
    // Expire a queued command from its musical due time, including time spent behind another Cue.
    const remainingMs = 500 - (positionMs - entry.atMs);
    if (remainingMs <= 0) { this.fail(new Error('网络 Cue 已错过播放位置，本次灯光触发已停止。请检查控台连接后重新播放')); return; }
    this.next++;
    this.sending = true;
    const sessionId = this.session;
    void window.tbLink.playMa2Audition({ version: 1, network: this.network, generation: this.generation,
      action: entry.action, sessionId, deadlineAt: Date.now() + remainingMs }).then(
      () => { if (sessionId === this.session) this.sending = false; },
      (error: unknown) => { if (!this.closed && sessionId === this.session) this.fail(error); }
    );
  }

  close(): void {
    this.closed = true;
    this.cancelPending();
  }

  private cancelPending(): void {
    if (this.sending) {
      void window.tbLink.cancelMa2Playback(this.session).catch(this.fail);
      this.sending = false;
    }
    this.session = crypto.randomUUID();
  }
}
