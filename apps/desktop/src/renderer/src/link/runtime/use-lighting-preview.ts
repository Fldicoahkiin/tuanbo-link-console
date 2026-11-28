import { useEffect, useRef, useState, type RefObject } from 'react';
import { lightingTimeOrigin, mtcOutputSettings, showGate } from '@tb/core/link';
import type { LightingDocument, MtcFrameRate } from '@tb/schema';
import { MediaMtcOutput } from '../../registry/media-mtc-output';
import { WorkbenchNetworkPreview } from '../../registry/workbench-network-preview';
import { useIntegrationStore } from '../stores/integration-store';
import { useShowStateStore } from '../stores/show-state-store';
import { reportCoordinatorError } from './runtime-action-log';

/**
 * The lighting of an editor preview: MIDI timecode from the song's MTC start, so the console's Timecode show
 * runs the lighting the way the show will. The workbench alone can audition visible Cue points over MA2
 * instead, using the same main-process ownership as a material audition. In timecode mode the main process's
 * one lights-off ledger (lighting-off-service.ts, design 01 R13) is told which executors the preview runs and, at stop,
 * owes their Off; what did not go out stays owed there and is sent once more when the console connects.
 * `mtcOrigin` is the song's MTC start, the one the program sends (2026-10-26: P1-follow previews used to
 * start from the console binding, 0 for a song made in the software). Without it the binding's start is used.
 */
export function useLightingPreview(input: { enabled: boolean; network: boolean; startPosition: () => number; document: LightingDocument | undefined; mtcOrigin?: (() => number) | undefined; audioRef: RefObject<HTMLAudioElement>; playing: boolean; frameRate: MtcFrameRate; onError: (message: string) => void; onOutputError: (message: string) => void }): { ready: boolean; stop: () => Promise<void> } {
  /** The last preview that played lighting: its executors' Off is owed when the operator stops. */
  const ownedRelease = useRef<{ document: LightingDocument } | null>(null);
  const [ready, setReady] = useState(false);
  const latest = useRef(input); latest.current = input;
  const stop = async (): Promise<void> => {
    const release = ownedRelease.current; ownedRelease.current = null;
    if (release) await owePreviewOff(release.document);
  };
  useEffect(() => () => {
    const release = ownedRelease.current; ownedRelease.current = null;
    if (release) void owePreviewOff(release.document).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      latest.current.onOutputError(message);
      reportCoordinatorError(message, failure => latest.current.onOutputError(failure));
    });
  }, []);
  useEffect(() => {
    const document = latest.current.document;
    if (!input.playing || !document?.tracks.length) { setReady(false); return; }
    const hasLightingContent = Boolean(document.ma2Bindings?.length) || document.tracks.some(track => track.clips.some(clip => clip.events.some(event => event.kind !== 'empty-cue')));
    const mtc = new MediaMtcOutput();
    let network: WorkbenchNetworkPreview | null = null;
    let mtcPortName: string | null = null;
    let mtcReport: { portName: string; error: string | null } | null = null;
    const reportMtc = (error: string | null): void => {
      if (!mtcPortName) return;
      mtcReport = { portName: mtcPortName, error };
      useIntegrationStore.setState({ previewMtc: mtcReport });
    };
    let unwatchShow: (() => void) | undefined;
    // A replaced preview is never released any more: only the latest one switches its executors off.
    const release = input.enabled && !input.network ? { document } : null;
    if (release) ownedRelease.current = release;
    let seekAudio: HTMLAudioElement | null = null;
    let cancelled = false; let timer: ReturnType<typeof setInterval> | null = null;
    // The main process was told this preview's timecode runs the song's executors: it is told when that ends.
    let claimed = false;
    const fail = (error: unknown, report = latest.current.onError): void => {
      const message = error instanceof Error ? error.message : String(error);
      report(message);
      reportCoordinatorError(message, report);
    };
    // A jump restarts the timecode with a full frame at the new position.
    const located = (): void => {
      mtc.stop();
      if (seekAudio) network?.locate(seekAudio.currentTime * 1000);
    };
    const releaseOutput = (): void => {
      unwatchShow?.();
      mtc.close();
      network?.close();
      network = null;
      if (claimed) {
        // Paused, replaced or failed: the executors are no longer in use here. No Off: only the operator's stop sends one.
        claimed = false;
        void window.tbLink.oweLightingOff({ version: 1, source: 'preview', phase: 'pause', document, song: null }).catch((error: unknown) => fail(error, latest.current.onOutputError));
      }
    };
    const cleanup = (): void => {
      if (mtcReport && useIntegrationStore.getState().previewMtc === mtcReport) useIntegrationStore.setState({ previewMtc: null });
      if (timer) clearInterval(timer);
      seekAudio?.removeEventListener('seeking', located); seekAudio?.removeEventListener('seeked', located);
      releaseOutput();
    };
    const current = (): boolean => !cancelled && (!release || ownedRelease.current === release);
    const start = async (): Promise<void> => {
      let sendsMtc = input.enabled && !input.network && hasLightingContent;
      let originMs = 0;
      const audio = input.audioRef.current;
      if (!audio || !audio.getAttribute('src')) { if (input.enabled) throw new Error('请先给节目添加音乐，再开启灯光试听'); return; }
      // Its executors are in use now: an Off still owed for them (an earlier stop) is not sent.
      const stopFailedOutput = (error: unknown): void => {
        sendsMtc = false;
        releaseOutput();
        if (current()) {
          reportMtc(error instanceof Error ? error.message : String(error));
          fail(error, latest.current.onOutputError);
        }
      };
      try {
        if (input.enabled && input.network) {
          const checkShow = (): void => {
            const { show } = useShowStateStore.getState();
            if (show.phase !== 'idle' && show.source !== 'preview' && showGate('workbench.trigger', show).kind === 'wait') {
              throw new Error('节目正在播放，工作台的网络 Cue 已停。节目停止后可以重新试听');
            }
          };
          checkShow();
          network = await WorkbenchNetworkPreview.open(document, stopFailedOutput);
          if (!current()) { cleanup(); return; }
          checkShow();
          unwatchShow = useShowStateStore.subscribe(() => {
            try { checkShow(); } catch (error) { stopFailedOutput(error); }
          });
          network?.locate(latest.current.startPosition());
          if (document.ma2Bindings?.some(binding => binding.nativeEvents?.length)) {
            latest.current.onOutputError('网络试听只触发时间线上可见的 Cue。要播放控台保留的其他动作，请用 MIDI 时间码');
          }
        }
        if (release) { claimed = true; await window.tbLink.oweLightingOff({ version: 1, source: 'preview', phase: 'start', document, song: null }); }
        if (current() && sendsMtc) {
          originMs = (latest.current.mtcOrigin ?? (() => lightingTimeOrigin(document)))();
          const settings = mtcOutputSettings(useIntegrationStore.getState().profile);
          mtcPortName = settings.portName;
          if (!settings.portName) throw new Error('请先在设备设置里选择 MIDI 时间码输出');
          await mtc.connect(settings.portName, false, settings.sendMode);
        }
      } catch (error) {
        stopFailedOutput(error);
      }
      if (!current()) { cleanup(); return; }
      seekAudio = audio; audio.addEventListener('seeking', located);
      if (!input.network) audio.addEventListener('seeked', located);
      setReady(true);
      timer = setInterval(() => {
        try {
          if (audio.paused || audio.ended || audio.seeking) return;
          if (document.loop.enabled && audio.currentTime * 1000 >= document.loop.endMs) { audio.currentTime = document.loop.startMs / 1000; mtc.stop(); return; }
          network?.tick(audio.currentTime * 1000);
          if (sendsMtc) {
            try { if (mtc.tick(audio.currentTime * 1000 + originMs, latest.current.frameRate) && !mtcReport) reportMtc(null); }
            catch (error) { stopFailedOutput(error); }
          }
        } catch (error) { cleanup(); fail(error); }
      }, 5);
    };
    void start().catch((error: unknown) => { cleanup(); if (!cancelled) fail(error); });
    return () => { cancelled = true; setReady(false); cleanup(); };
  }, [input.playing, input.audioRef, input.enabled, input.network]);
  return { ready: !input.enabled || !input.document?.tracks.length || ready, stop };
}

/** The preview stopped: the ledger owes its executors' Off. Throws with why when one did not go out. */
async function owePreviewOff(document: LightingDocument): Promise<void> {
  const result = await window.tbLink.oweLightingOff({ version: 1, source: 'preview', phase: 'stop', document, song: null });
  if (result.failed.length) throw new Error([...new Set(result.failed.map(failure => failure.reason))].join('；'));
}
