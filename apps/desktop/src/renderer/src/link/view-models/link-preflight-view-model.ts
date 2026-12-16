import { includesPixelDesk } from '@tb/core/link';
import { collectCueMidiOutputProfileIds, expectedMa2Shows, preflightLogEntries, runLinkPreflight, type PreflightCheck, type PreflightMode, type PreflightReport } from '@tb/core/link';
import { ma2NetworkStatusSchema } from '@tb/schema';
import type { LinkMidiAdapter } from '../../registry/link-midi-adapter';
import { recordRuntimeOperator } from '../runtime/runtime-action-log';
import { deskObservation, useDeskStatusStore } from '../stores/desk-status-store';
import { deskOutputStatus, deskPreflight } from './status-center';
import { useDocumentStore } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { linkDesktopViewModel } from './link-desktop-view-model';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { requireOutputLicense } from '../../registry/license-output';

/** Preflight advisories already logged in this window's run (preflightLogEntries). */
const notedAdvisories = new Set<string>();

/** `midi`: the window's MIDI port list, read again for the check (it opens nothing). */
export async function runDesktopPreflight(
  midi: Pick<LinkMidiAdapter, 'initialize'>,
  mode: PreflightMode,
  mtcRequirement: 'running' | 'start-on-go' | 'awaiting-external-start' | 'internal',
  p1ClockObserved = false,
  options: { internalMtcOutputEnabled?: boolean } = {},
  assertCurrent: () => void = () => undefined
): Promise<PreflightReport> {
  const document = useDocumentStore.getState();
  const integration = useIntegrationStore.getState();
  if (!document.project) throw new Error('还没打开工程，请先打开一个工程');
  if (!document.path) throw new Error('工程还没保存，请先保存再播放');
  if (!integration.profile) throw new Error(integration.error ?? '连接设置还没读取，请在设置里检查 OBS 和 MIDI 连接');
  await requireOutputLicense();
  assertCurrent();

  useRuntimeStore.getState().setState({ preflight: null, mode });
  const selectedId = useRuntimeStore.getState().currentItemId;
  const rundown = mtcRequirement === 'internal' ? document.project.rundown.filter((item) => item.id === selectedId) : document.project.rundown;
  const mediaIds = new Set(rundown.flatMap((item) => item.referenceMediaClips.map((clip) => clip.assetId)));
  const inspectedProject = mtcRequirement === 'internal' ? { ...document.project, rundown, mediaAssets: document.project.mediaAssets.filter((asset) => mediaIds.has(asset.id)) } : document.project;
  const pictureProblems: PreflightCheck[] = [];
  const pictureFailed = (id: string, label: string, error: unknown): void => {
    pictureProblems.push({ id, label, status: 'warning', detail: `${error instanceof Error ? error.message : String(error)}；不影响音乐和灯光，需要画面时再处理` });
  };
  if (integration.obs.status === 'connected' && inspectedProject.mediaAssets.length) {
    await linkDesktopViewModel.prepareObsMediaScenes(document.path, inspectedProject, useDisplayPreferences.getState().preciseSeeking)
      .catch((error: unknown) => pictureFailed('obs.preparation', 'OBS 素材准备', error));
    assertCurrent();
  }
  const needsMidi = mtcRequirement !== 'internal'
    || (options.internalMtcOutputEnabled !== false && Boolean(integration.profile.internalPlayer?.mtcOutputPortProfileId))
    || collectCueMidiOutputProfileIds(inspectedProject).length > 0;
  if (needsMidi) useIntegrationStore.getState().setMidiPorts(await midi.initialize());
  assertCurrent();
  const [assets, security, inventory, snapshots, appInfo] = await Promise.all([
    linkDesktopViewModel.inspectProjectAssets(document.path, inspectedProject),
    linkDesktopViewModel.getSecurityPreflight(),
    integration.obs.status === 'connected'
      ? linkDesktopViewModel.readObsInventory().catch((error: unknown) => { pictureFailed('obs.inventory', 'OBS 场景读取', error); return emptyInventory(); })
      : Promise.resolve(integration.inventory ?? emptyInventory()),
    // Auto-follow invokes this only after a real P1 sample. The established
    // connection supplies process identity/version; the sample proves liveness.
    p1ClockObserved || mtcRequirement === 'internal' ? Promise.resolve(Object.values(integration.processes)) : linkDesktopViewModel.getExternalSnapshots(),
    linkDesktopViewModel.getAppInfo()
  ]);
  assertCurrent();
  // Cue numbers are only meaningful in the show they were read from.
  const project = document.project;
  const ma2 = rundown.some(item => expectedMa2Shows(project, item.id).length > 0)
    ? ma2NetworkStatusSchema.parse(await linkDesktopViewModel.getMa2NetworkStatus()) : null;
  const ma2Show = ma2?.state === 'connected' && !ma2.awaitingRead ? await linkDesktopViewModel.getMa2CurrentShow() : undefined;
  assertCurrent();
  useIntegrationStore.getState().setAppInfo(appInfo);
  for (const snapshot of snapshots) useIntegrationStore.getState().setProcess(snapshot);
  useIntegrationStore.getState().setInventory(inventory);
  const p1 = snapshots.find((snapshot) => snapshot.id === 'p1');
  const currentRuntime = useRuntimeStore.getState();
  const currentMidiPorts = useIntegrationStore.getState().midiPorts;
  const report = runLinkPreflight({
    mode,
    pictureRequirement: 'optional',
    mtcRequirement,
    ...options,
    project: document.project,
    profile: integration.profile,
    currentItemId: currentRuntime.currentItemId,
    referenceAssets: assets.referenceAudio,
    mediaAssets: assets.media,
    obs: {
      authenticated: integration.obs.status === 'connected',
      version: integration.obs.obsVersion,
      ...inventory
    },
    midi: {
      ports: currentMidiPorts.map((port) => ({
        name: port.name,
        direction: port.direction,
        connected: port.state === 'connected'
      })),
      mtcUpdating: currentRuntime.lastMtcAt !== null && performance.now() - currentRuntime.lastMtcAt <= 500,
      mtcStable: currentRuntime.mtcStable,
      detectedFrameRate: currentRuntime.detectedFrameRate
    },
    processes: {
      p1: { running: p1?.status === 'running', version: p1?.fileVersion ?? null }
    },
    availableDiskBytes: appInfo.availableDiskBytes,
    minimumDiskBytes: 1_073_741_824,
    credentialsDecryptable: security.credentialDecryptable,
    logRedactionReady: security.logRedactionReady,
    ...(ma2Show !== undefined ? { ma2Show } : {})
  });
  report.checks.push(...pictureProblems);
  const last = deskObservation(useDeskStatusStore.getState().last, document, includesPixelDesk ? JSON.stringify(integration.profile.pixelDestination) : undefined);
  const desk = deskPreflight(deskOutputStatus(document.project, last));
  if (desk) report.checks.push(desk);
  // One summary with every result in its details; blocking checks every time, advisories once per run.
  for (const entry of preflightLogEntries(report.checks, notedAdvisories, document.project.projectId)) {
    assertCurrent();
    await linkDesktopViewModel.recordLog({ ...entry, category: 'preflight', projectId: document.project.projectId,
      ...(currentRuntime.currentItemId ? { itemId: currentRuntime.currentItemId } : {}) });
  }
  if (report.passed) {
    assertCurrent();
    const profile = {
      ...integration.profile,
      updatedAt: new Date().toISOString(),
      lastSuccessfulPreflight: {
        checkedAt: report.checkedAt,
        applicationVersion: appInfo.version,
        mode: report.mode,
        checks: report.checks.map((check) => {
          if (check.status === 'blocking') throw new Error('通过的预检不能包含阻断项');
          return { id: check.id, label: check.label, status: check.status, detail: check.detail };
        })
      }
    };
    await linkDesktopViewModel.saveIntegrationProfile({ profile });
    assertCurrent();
    useIntegrationStore.getState().setProfile(profile);
  }
  assertCurrent();
  await recordRuntimeOperator(document.project.projectId, document.project.rundown.find(item => item.id === currentRuntime.currentItemId), '开播前检查', { mode: report.mode, passed: report.passed });
  assertCurrent();
  useRuntimeStore.getState().setState({ preflight: report, mode: report.mode });
  return report;
}

function emptyInventory() {
  return { scenes: [], inputs: [], inputKinds: {}, inputAudioStates: {}, sceneItems: {}, filters: {}, transitions: [], sourceSizes: {} };
}
