import type { VjGeometry, VjGeometryDrag, VjRegion } from '@tb/schema';

export type VjGeometryHandlers = {
  preview: (regionId: string, geometry: VjGeometry) => void;
  finish: (regionId: string, geometry: VjGeometry) => boolean;
  cancel: () => void;
};
type Destination = Pick<Extract<VjGeometryDrag, { phase: 'begin' }>, 'connection' | 'monitor' | 'regionId'>;
type Send = (request: VjGeometryDrag) => Promise<VjRegion[] | null>;

export class VjGeometrySender {
  private readonly id = crypto.randomUUID();
  private opened = false;
  private pending: VjGeometry | null = null;
  private terminal: 'finish' | 'cancel' | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private closed = false;
  private released = false;
  private lastSent = '';
  private nextSend = 0;

  constructor(readonly destination: Destination, readonly kind: VjGeometry['kind'], private readonly send: Send,
    private readonly settled: (regions: VjRegion[] | null, error?: unknown) => void) {}

  get finishing(): boolean { return this.released; }

  preview(geometry: VjGeometry): void {
    if (this.closed || this.terminal) return;
    this.pending = geometry;
    this.schedule();
  }

  finish(geometry: VjGeometry): void {
    if (this.closed || this.terminal) return;
    this.pending = geometry;
    this.terminal = 'finish';
    this.released = true;
    this.schedule();
  }

  cancel(): void {
    if (this.closed) return;
    this.pending = null;
    this.terminal = 'cancel';
    this.schedule();
  }

  private schedule(): void {
    if (this.busy) return;
    clearTimeout(this.timer);
    if (this.terminal) void this.flush();
    else this.timer = setTimeout(() => void this.flush(), Math.max(0, this.nextSend - performance.now()));
  }

  private async flush(): Promise<void> {
    if (this.closed) return;
    this.busy = true;
    const geometry = this.pending;
    this.pending = null;
    this.nextSend = performance.now() + 32;
    try {
      if (this.terminal === 'cancel') {
        if (this.opened) await this.send({ phase: 'cancel', id: this.id });
        this.complete(null);
      } else if (geometry) {
        const encoded = JSON.stringify(geometry);
        if (!this.opened) {
          this.opened = true;
          await this.send({ ...this.destination, phase: 'begin', id: this.id, geometry });
          this.lastSent = encoded;
          if (this.terminal === 'finish' && !this.pending) this.pending = geometry;
        } else if (this.terminal === 'finish') {
          const result = await this.send({ phase: 'finish', id: this.id, geometry });
          this.complete(result);
        } else if (encoded !== this.lastSent) {
          await this.send({ phase: 'move', id: this.id, geometry });
          this.lastSent = encoded;
        }
      }
    } catch (error) {
      this.closed = true;
      try { if (this.opened && this.terminal !== 'cancel') await this.send({ phase: 'cancel', id: this.id }); }
      catch (rollback) { this.settled(null, new AggregateError([error, rollback], String(error) + '。未能恢复大屏位置：' + String(rollback))); return; }
      this.settled(null, error);
    } finally {
      this.busy = false;
      if (!this.closed && (this.pending || this.terminal === 'cancel')) this.schedule();
    }
  }

  private complete(result: VjRegion[] | null): void {
    this.closed = true;
    this.settled(result);
  }
}
