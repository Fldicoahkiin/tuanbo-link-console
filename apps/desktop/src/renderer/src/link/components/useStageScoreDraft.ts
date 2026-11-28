import { useEffect, useMemo, useState } from 'react';
import { compileLightingScore, depthRowCandidates, lightingBriefRows, lightingRowMismatch, movementNames, StageScoreDepthError, StageScoreDirectionError, StageScoreFocusError } from '@tb/core/link';
import type { LightingBrief, LightingDecision, LightingPhrase, LightingScore, StageInventory, StagePlan, StageRow, StageSession } from '@tb/schema';

type Draft = {
  brief: string;
  selected: string[] | null;
  bpm: string;
  level: string;
  phrases: LightingPhrase[];
  useFocusPresets: boolean;
  proposal?: LightingScore['proposal'];
  pending?: Extract<LightingDecision, { kind: 'chooseRows' }>['choices'] | undefined;
};

const memberKey = (ids: number[]) => [...ids].sort((a, b) => a - b).join(',');
export const scoreRowKey = (row: StageRow) => memberKey(row.fixtures.map((f) => f.id));

export function resolveScoreSelection(rows: StageRow[], selected: string[] | null) {
  const confirmed = rows.filter((row) => row.checked);
  if (!selected) return confirmed;
  const available = new Map(confirmed.map((row) => [scoreRowKey(row), row]));
  return selected.flatMap((key) => available.get(key) ?? []);
}

function matchingRows(candidates: number[], facts: LightingBrief['rows'], criteria: LightingPhrase['rowCriteria']) {
  return candidates.filter(n => facts[n - 1] && criteria && !lightingRowMismatch(criteria, facts, n));
}

/** Revisit only choices that were originally resolved from the drawing. Named and manually pinned rows stay explicit. */
function revisedDepthChoices(plan: StagePlan, rows: StageRow[], draft: Draft) {
  const proposal = draft.proposal;
  if (proposal?.kind !== 'chooseRows' || proposal.phrases.length !== draft.phrases.length) return [];
  const facts = lightingBriefRows(plan, rows);
  return proposal.choices.flatMap(({ phraseIndex, rows: candidates }) => {
    const phrase = draft.phrases[phraseIndex];
    const proposed = proposal.phrases[phraseIndex];
    if (!phrase?.rowCriteria?.depth || typeof phrase.row !== 'number' || !candidates.includes(phrase.row) ||
      proposed?.movement !== phrase.movement || proposed.rowCriteria?.depth !== phrase.rowCriteria.depth) return [];
    const [row, second] = matchingRows(candidates, facts, phrase.rowCriteria);
    return row && !second && row !== phrase.row ? [{ phraseIndex, from: phrase.row, row }] : [];
  });
}

export function previewStageScore(plan: StagePlan, draft: Draft, rows: StageRow[], inventory: StageInventory) {
  if (!draft.phrases.length) return null;
  if (draft.selected && rows.length !== draft.selected.length)
    return { reason: '参与编排的灯排已拆分、合并或移除。请核对当前选择，再生成编排。' };
  const next = draft.pending?.[0];
  if (next) {
    const phrase = draft.phrases[next.phraseIndex]!;
    const facts = lightingBriefRows(plan, rows);
    const criteria = phrase.rowCriteria;
    const candidates = matchingRows(next.rows, facts, criteria);
    if (criteria?.depth) {
      if (candidates.length === 1) return { resolvedDepth: { phraseIndex: next.phraseIndex, row: candidates[0]! } };
      const undirected = plan.audience ? lightingBriefRows({ ...plan, audience: null }, rows) : facts;
      const scope = depthRowCandidates(criteria, undirected, 'unknown');
      if (scope.some(n => next.rows.includes(n))) {
        const target = criteria.depth === 'nearest' ? '最近' : '最远';
        return { needsAudience: true, inspectDepth: Boolean(plan.audience), directionRows: scope, reason: '第 ' + (next.phraseIndex + 1) + ' 段要选离观众' + target + '的一排。' +
          (plan.audience ? '按当前方向无法确定，请核对观众侧和灯排位置。' : '请选择图上观众所在的一侧。') };
      }
      const compared = depthRowCandidates(criteria, facts, 'known');
      if (compared.length)
        return { inspectDepth: true, directionRows: compared, reason: '按当前台口方向，无法从灯位区分所要求的近排或远排。请核对表演区和灯位，或直接指定灯排名。' };
    }
    if (!candidates.length) return { reason: '候选灯排的记录已有变化。请重新核对灯排后生成编排。' };
    return { reason: '第 ' + (next.phraseIndex + 1) + ' 段「' + movementNames[phrase.movement] + '」用哪一排？',
      choice: { phraseIndex: next.phraseIndex, candidates } };
  }
  const score: LightingScore = {
    brief: draft.brief,
    rows: rows.map((r) => r.fixtures[0]!.id),
    bpm: Number(draft.bpm),
    level: Number(draft.level),
    phrases: draft.phrases,
    ...(draft.useFocusPresets && { useFocusPresets: true }),
    ...(draft.proposal && { proposal: draft.proposal }),
  };
  if (!Number.isInteger(score.bpm) || score.bpm < 30 || score.bpm > 240)
    return { reason: '速度请输入 30 至 240 之间的整数。' };
  if (!Number.isInteger(score.level) || score.level < 1 || score.level > 100)
    return { reason: '亮度请输入 1 至 100 之间的整数。' };
  try {
    return { score, compiled: compileLightingScore(plan, score, inventory) };
  } catch (error) {
    const changes = error instanceof StageScoreDepthError ? revisedDepthChoices(plan, rows, draft) : [];
    const canRepair = error instanceof StageScoreDepthError && changes.some(c => c.phraseIndex === error.phraseIndex);
    const directionRows = canRepair ? [...new Set(changes.flatMap(c => [c.from, c.row]))] :
      error instanceof StageScoreDepthError && error.comparedRows.length ? error.comparedRows : undefined;
    return { reason: error instanceof Error ? error.message : String(error),
      depthChanges: canRepair ? changes : [],
      directionRows,
      inspectDepth: Boolean(directionRows?.length),
      focusRow: error instanceof StageScoreFocusError ? error.row : undefined,
      needsAudience: error instanceof StageScoreDirectionError && error.needsAudience,
      overlap: error instanceof StageScoreDirectionError ? error.overlap : undefined };
  }
}

function pinRow(draft: Draft, phraseIndex: number, row: number): Draft {
  if (draft.pending?.[0]?.phraseIndex !== phraseIndex) return draft;
  return { ...draft, phrases: draft.phrases.map((phrase, i) => i === phraseIndex ? { ...phrase, row } : phrase),
    pending: draft.pending.slice(1) };
}

export function useStageScoreDraft(
  plan: StagePlan,
  inventory: StageInventory,
  viewing: boolean,
  previous: StageSession['previousScore'],
) {
  const [draft, setDraft] = useState<Draft>(() => ({
    brief: '从观众左向右逐台点亮，再从两翼向中间收，每拍一步。',
    selected: null,
    bpm: '120',
    level: '35',
    phrases: [],
    useFocusPresets: false,
  }));
  const selectedRows = useMemo(() => resolveScoreSelection(plan.rows, draft.selected), [plan.rows, draft.selected]);
  const selectedNames = selectedRows.map((row) => row.name);
  const [generating, setGenerating] = useState(false),
    [error, setError] = useState('');
  const review = useMemo(() => previewStageScore(plan, draft, selectedRows, inventory), [plan, draft, selectedRows, inventory]);
  const resolved = review?.resolvedDepth;
  useEffect(() => {
    if (resolved) setDraft(current => current === draft ? pinRow(current, resolved.phraseIndex, resolved.row) : current);
  }, [draft, resolved]);
  const contents = useMemo(() => review?.compiled && JSON.stringify(review.compiled), [review]);
  const [viewedContents, setViewedContents] = useState<string>();
  useEffect(() => {
    if (viewing) setViewedContents(contents);
  }, [viewing, contents]);
  const edit = (patch: Partial<Draft>) => {
    setError('');
    // Different fixtures or a different request need a fresh proposal. Timing edits only recalculate the same actions.
    const reset = patch.brief !== undefined || patch.selected !== undefined;
    setDraft((previous) => ({
      ...previous,
      ...(patch.phrases && previous.selected === null && { selected: selectedRows.map(scoreRowKey) }),
      ...(reset && { phrases: [], proposal: undefined, pending: undefined }),
      ...(patch.selected && { useFocusPresets: false }),
      ...patch,
    }));
  };
  const generate = async () => {
    setError('');
    setDraft((previous) => ({ ...previous, selected: selectedRows.map(scoreRowKey), phrases: [], proposal: undefined, pending: undefined }));
    setGenerating(true);
    try {
      const focusPresets =
        draft.useFocusPresets &&
        selectedRows
          .filter((row) => row.focusPreset)
          .map((row) => '2.' + row.focusPreset + ' ' + (inventory.presets.find((p) => p.number === row.focusPreset)?.name ?? ''));
      const answer = await window.tbLink.planStageLighting({
        text: draft.brief,
        rows: lightingBriefRows(plan, selectedRows),
        ...(focusPresets && focusPresets.length && { focusPresets }),
      });
      if (answer.kind === 'unsupported') {
        setError(answer.reason);
        return;
      }
      setDraft((previous) => ({
        ...previous,
        phrases: answer.phrases,
        proposal: answer,
        pending: answer.kind === 'chooseRows' ? answer.choices : undefined,
        bpm: answer.bpm === null ? previous.bpm : String(answer.bpm),
        level: answer.level === null ? previous.level : String(answer.level),
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setGenerating(false);
    }
  };
  return {
    draft,
    selectedRows,
    selectedNames,
    edit,
    useCurrentDepth: () => {
      const changes = new Map(review?.depthChanges?.map(({ phraseIndex, row }) => [phraseIndex, row]));
      if (changes.size) edit({ phrases: draft.phrases.map((p, i) => {
        const row = changes.get(i);
        return row ? { ...p, row, orderedTies: undefined } : p;
      }) });
    },
    confirmTieOrder: () => {
      const overlap = review?.overlap;
      if (!overlap?.canUseRowOrder) return;
      const ids = new Set(overlap.fixtures);
      edit({ phrases: draft.phrases.map((p, i) => i !== overlap.phraseIndex ? p : {
        ...p, orderedTies: [...(p.orderedTies ?? []).filter(group => !group.some(id => ids.has(id))), overlap.fixtures],
      }) });
    },
    chooseRow: (row: number) => {
      const choice = review?.choice;
      if (!choice?.candidates.includes(row)) return;
      setDraft(previous => pinRow(previous, choice.phraseIndex, row));
    },
    generate,
    review,
    error,
    generating,
    reusePrevious: previous && (() => {
      const { score, members } = previous;
      setError('');
      setDraft({
        brief: score.brief, selected: members.map(memberKey), bpm: String(score.bpm), level: String(score.level),
        phrases: score.phrases, proposal: score.proposal, useFocusPresets: Boolean(score.useFocusPresets),
      });
    }),
    selectRows: (rows: StageRow[]) => edit({ selected: rows.map(scoreRowKey) }),
    viewed: Boolean(contents && contents === viewedContents),
  };
}
