/** At most one operation is in flight and one latest position is waiting. */
export class LatestPosition {
  private pending: number | null = null;
  private running = false;
  private cancelled = false;
  private revision = 0;
  private latest: number | null = null;
  private dwell: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly apply: (position: number, current: () => boolean) => Promise<void>, private readonly settled: () => void,
    private readonly failed: (error: unknown) => void) {}
  push(position: number, moving = false): void {
    if (this.cancelled) return;
    if (this.latest === position && (this.running || this.dwell !== null)) {
      if (!moving && this.dwell !== null) this.release();
      return;
    }
    this.latest = position; this.revision++; this.pending = position;
    // Paint follows each display frame. Only start a decoder when the hand
    // rests briefly, or immediately when the operator releases the pointer.
    if (moving) {
      if (this.dwell !== null) clearTimeout(this.dwell);
      this.dwell = setTimeout(() => this.release(), 80);
    } else this.release();
  }
  private release(): void {
    if (this.dwell !== null) clearTimeout(this.dwell);
    this.dwell = null;
    if (!this.running && !this.cancelled) void this.flush();
  }
  cancel(): void {
    this.cancelled = true; this.pending = null;
    if (this.dwell !== null) clearTimeout(this.dwell);
    this.dwell = null;
  }
  private async flush(): Promise<void> {
    this.running = true;
    try {
      while (!this.cancelled && this.dwell === null && this.pending !== null) {
        const position = this.pending, revision = this.revision; this.pending = null;
        const current = (): boolean => !this.cancelled && revision === this.revision;
        try {
          await this.apply(position, current);
        } catch (error) {
          // A rejected seek belongs to the position it tried. The operator may already
          // have released the pointer elsewhere while OBS was confirming that frame.
          if (current()) this.failed(error);
        }
      }
      if (!this.cancelled && this.pending === null) this.settled();
    } finally { this.running = false; }
  }
}
