import type { PixelDestination, PixelTrack, PixelWallControl, PixelWallEnded } from '@tb/schema';
import { toUserErrorReason, withPixelCueGeometry } from '@tb/core/link';
import type { PixelProgramOutput } from './pixel-program-output';

type Output = Pick<PixelProgramOutput, 'drawAtPosition' | 'close'> & Partial<Pick<PixelProgramOutput, 'readOutput'>>;
type Session = { lease: string; output?: Output; destination?: PixelDestination; track?: PixelTrack };
type Dependencies = {
  assertStopped(): void;
  prepare(assertCurrent: () => void): Promise<PixelDestination>;
  output(fault: (message: string) => void): Output;
  ended(event: PixelWallEnded): void;
  report(message: string, failed: boolean): void;
};

/** An explicitly opened editor session owns the wall until it stops or the show claims it. */
export class PixelWallAudition {
  private session: Session | null = null;
  private releasing: Promise<void> | null = null;
  constructor(private readonly deps: Dependencies) {}

  async readOutput(slice: number) {
    const session = this.session;
    const frame = await session?.output?.readOutput?.(slice);
    return this.session === session ? frame ?? null : null;
  }

  async control(request: PixelWallControl): Promise<void> {
    if (request.action === 'start') {
      this.deps.assertStopped();
      if (this.session) throw new Error('实灯试调已在使用');
      const session: Session = { lease: request.lease };
      this.session = session;
      try {
        if (this.releasing) await this.releasing;
        const assertCurrent = (): void => {
          if (this.session !== session) throw new Error('实灯试调已结束');
          this.deps.assertStopped();
        };
        assertCurrent();
        const destination = await this.deps.prepare(assertCurrent);
        assertCurrent();
        session.destination = destination;
        session.output = this.deps.output(reason => {
          if (this.session === session) void this.release(reason, true);
          else this.ended(session, reason, true);
        });
        this.deps.report('已开启实灯试调', false);
      } catch (error) {
        if (this.session === session) {
          this.session = null;
          this.deps.report(toUserErrorReason(error), true);
        }
        throw error;
      }
      return;
    }
    const session = this.session;
    if (request.action === 'stop') {
      if (session?.lease === request.lease) await this.release('实灯试调已停止');
      return;
    }
    if (!session || session.lease !== request.lease || !session.output || !session.destination) throw new Error('实灯试调已结束');
    try {
      this.deps.assertStopped();
      if (request.layout) session.track = request.layout;
      const track = session.track;
      if (!track) throw new Error('尚未收到试调灯箱的配灯');
      if (request.cue !== undefined) track.cues = request.cue ? [request.cue] : [];
      else if (request.geometry) track.cues = [withPixelCueGeometry(track.cues[0] ?? null, request.geometry)];
      session.output.drawAtPosition({ item: request.lease, track, destination: session.destination, ms: request.ms, soundLevel: request.level, music: request.music });
    } catch (error) {
      void this.release(toUserErrorReason(error), true);
      throw error;
    }
  }

  /** Revoke synchronously, including a start still waiting for authorization. Every subsequent
   * formal frame waits for the same black frame and stream termination packets. */
  release(message: string, failed = false): Promise<void> | null {
    const session = this.session;
    if (!session) return this.releasing;
    this.session = null;
    if (session.output) {
      const closing = session.output.close();
      this.releasing = closing;
      const settled = (): void => { if (this.releasing === closing) this.releasing = null; };
      void closing.then(settled, (error: unknown) => {
        settled();
        this.ended(session, '停止实灯试调失败：' + toUserErrorReason(error), true);
      });
    }
    this.ended(session, message, failed);
    return this.releasing;
  }

  private ended(session: Session, message: string, failed: boolean): void {
    this.deps.report(message, failed);
    this.deps.ended({ lease: session.lease, message, failed });
  }
}
