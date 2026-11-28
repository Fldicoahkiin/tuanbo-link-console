import { mergeMa2MetadataCommand } from '@tb/core/link';
import type { SelectedLightRequest } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { currentShowWait } from '../stores/show-state-store';

import { ma2MaterialConnection, scanMa2Materials } from '../stores/ma2-material-read-store';

export type PresetDrag = { id: string; documentId: number; name: string; input: SelectedLightRequest };

export async function preparePresetCue(draft: PresetDrag) {
  const state = () => {
    const current = useDocumentStore.getState();
    if (!current.project || current.documentId !== draft.documentId) throw new Error('工程已切换，请重新拖动预设。');
    return current;
  };
  const wait = currentShowWait('ma2.sync.write');
  if (wait) throw new Error(wait);
  state();
  const connection = await ma2MaterialConnection(true);
  if (!connection.network) throw new Error('请先连接 MA2 网络控台，再拖入选灯预设。');
  const endpoint = connection.network.host + ':' + connection.network.port;
  let pool = state().project?.ma2MaterialLibrary;
  if (!pool?.library || pool.library.sourceUnverified) {
    await scanMa2Materials(connection);
    pool = state().project?.ma2MaterialLibrary;
  }
  if (!pool?.library || pool.library.sourceUnverified || pool.source !== endpoint) throw new Error('请先读取当前控台的素材，再拖入预设。');
  const { show, generation, version } = pool.library.directory;
  const live = await window.tbLink.readMa2EffectLibrary({ ...connection, targets: [], details: 'source' });
  if (live.sourceUnverified || live.directory.show !== show || live.directory.generation !== generation || live.directory.version !== version)
    throw new Error('控台或 Show 已变化，请刷新控台素材后再拖入。');
  state();
  const result = await window.tbLink.createPresetMaterial({ requestId: draft.id, network: connection.network, show, input: draft.input });
  try {
    state();
    const refreshed = await window.tbLink.readMa2EffectLibrary({ ...connection, expectedSource: { show, generation, version }, targets: [result.sequence] });
    const sequence = refreshed.sequences.find(row => row.sequence === result.sequence && row.name === result.label);
    const cue = sequence?.cues.find(row => Number(row.number) === 1);
    if (!cue) throw new Error('控台未读回刚创建的 Cue。');
    state().executeForDocument(draft.documentId, mergeMa2MetadataCommand(endpoint, refreshed));
    return { reference: { name: draft.name, sequence: result.sequence, cue: cue.number, executor: '' }, source: { endpoint, show } };
  } catch (cause) {
    throw new Error('控台已创建 Sequence ' + result.sequence + ' · Cue 1。' + (cause instanceof Error ? cause.message : String(cause)));
  }
}
