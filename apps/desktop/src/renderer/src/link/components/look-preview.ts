import type { ManagedMediaEvent } from '@tb/core/link';

/** Never put yesterday's pointer positions behind a busy OBS connection. */
export class LookPreview {
  private pending: ManagedMediaEvent | null = null;
  private busy = false;
  private disposed = false;
  constructor(private readonly send: (event: ManagedMediaEvent) => Promise<void>, private readonly fail: (error: unknown) => void) {}

  push(event: ManagedMediaEvent): void {
    if (this.disposed) return;
    if (this.busy) { this.pending = event; return; }
    this.busy = true;
    void this.send(event).catch(error => {
      if (!this.disposed) this.fail(error);
    }).finally(() => {
      this.busy = false;
      const next = this.pending;
      this.pending = null;
      if (next) this.push(next);
    });
  }

  close(): void { this.disposed = true; this.pending = null; }
}
