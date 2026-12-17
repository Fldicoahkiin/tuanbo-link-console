import { z } from 'zod';
import { type PhosphorScreenRequest, phosphorScreensSchema, type VjLocate, phosphorSceneSchema, phosphorTargetSchema } from '@tb/schema';
import type { PhosphorDropBridge } from './phosphor-drop';

const restored = z.strictObject({ restored: z.literal(true) });
const captured = z.strictObject({ scene: phosphorSceneSchema.nullable() });
const matrix = z.strictObject({ slots: z.array(phosphorTargetSchema.required()) });
const cleared = z.strictObject({ selected: z.literal(0) });
const selected = z.strictObject({ selected: z.number().int().positive() });

type Binding = {
  key: string;
  projectId: string | null;
  scene: string | null;
  opening?: Promise<void> | undefined;
  loaded: boolean;
  changed: boolean;
};

/** One embedded matrix for the document, shared by all songs. No OSC discovery or loopback port. */
export class PhosphorColumns {
  private active: Binding | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor(private bridge: PhosphorDropBridge, private prepareHidden: () => Promise<void>,
    edited: (key: string) => void, save: () => void) {
    bridge.onEdit = key => {
      if (this.active?.key !== key || !this.active.loaded) return;
      this.active.changed = true;
      edited(key);
    };
    bridge.onSave = key => {
      if (this.active?.key === key && this.active.loaded) save();
    };
  }

  async bind(key: string, projectId: string | null, scene?: string): Promise<void> {
    if (this.active?.key === key) return;
    const previous = this.active;
    const binding = this.active = { key, projectId, scene: scene ?? null, loaded: false, changed: false };
    // Ordinary projects never start a second process. Reset an already open editor on a switch.
    if (scene || this.bridge.connected || previous?.opening) await this.load(binding);
  }

  private load(doc: Binding): Promise<void> {
    if (doc.opening) return doc.opening;
    if (doc.loaded && this.bridge.connected) return Promise.resolve();
    doc.loaded = false;
    const open = async () => {
      if (!this.bridge.connected) await this.prepareHidden();
      await this.bridge.waitReady();
      if (this.active !== doc) return;
      restored.parse(await this.bridge.request(doc.key, { op: 'restore', scene: doc.scene }));
      doc.loaded = true;
    };
    doc.opening = open().finally(() => { doc.opening = undefined; });
    return doc.opening;
  }

  async open(): Promise<void> {
    const doc = this.document();
    await this.load(doc);
    this.check(doc);
  }

  private document(): Binding {
    if (!this.active) throw new Error('请先打开联动台工程。');
    return this.active;
  }

  private check(doc: Binding): void {
    if (this.active !== doc) throw new Error('已经切换工程，已取消上一个工程的 VJ 操作。');
    if (!doc.loaded || !this.bridge.connected) throw new Error('当前工程的 VJ 画面还未就绪，请打开 VJ 检查。');
  }

  async capture(key: string): Promise<string | null> {
    const doc = this.document();
    if (doc.key !== key) throw new Error('工程已切换，无法保存上一个工程的 VJ 画面。');
    if (doc.opening) await doc.opening;
    // If the editor was never used, the existing scene (if any) stays in the document.
    if (!doc.loaded && !doc.changed) return null;
    this.check(doc);
    const { scene } = captured.parse(await this.bridge.request(key, { op: 'capture' }));
    this.check(doc);
    if (!scene && (doc.scene || doc.changed)) throw new Error('未能读取当前 VJ 画面，已取消保存。');
    doc.changed = false;
    doc.scene = scene;
    return scene;
  }

  async screens({ sessionId, action }: PhosphorScreenRequest, guard: () => void) {
    const doc = this.document();
    if (doc.key !== sessionId) throw new Error('当前工程已切换，请重新打开外接大屏设置。');
    await this.load(doc);
    this.check(doc);
    guard();
    const result = phosphorScreensSchema.parse(await this.bridge.request(doc.key, { op: 'screen', action }));
    this.check(doc);
    const output = 'output' in action ? result.outputs.find(row => row.id === action.output) : undefined;
    if ((action.kind === 'open' && !output?.open) || (action.kind === 'close' && output?.open !== false)
      || (action.kind === 'apply' && (output?.width !== action.width || output.height !== action.height || output.screen !== (action.target?.key ?? '')))
      || (action.kind === 'split' && !result.outputs.some(row => row.id === result.first))) {
      throw new Error('大屏返回的设置与操作不一致，请刷新后核对。');
    }
    return result;
  }

  async placeMedia(key: string, path: string, label: string) {
    const doc = this.document();
    if (doc.key !== key) throw new Error('工程已切换，已取消添加大屏素材。');
    this.check(doc);
    const result = await this.bridge.request(doc.key, { op: 'media', path, label });
    this.check(doc);
    return phosphorTargetSchema.required().strict().parse(result);
  }

  async inspect() {
    const doc = this.document();
    this.check(doc);
    const { slots } = matrix.parse(await this.bridge.request(doc.key, { op: 'inspect' }));
    this.check(doc);
    return { slots, columns: [...new Set(slots.map(slot => slot.column))].sort((a, b) => a - b) };
  }

  trigger(column: number, current: () => boolean, layer?: string, projectId?: string): Promise<void> {
    return this.select(current, projectId, () => ({ op: 'trigger', column, layer }));
  }

  locate(targets: VjLocate['targets'], current: () => boolean, projectId: string, scope: VjLocate['scope'], positionMs: number, paused: boolean): Promise<void> {
    return this.select(current, projectId, () => ({ op: 'locate', targets, scope, positionMs, paused }));
  }

  private select(current: () => boolean, projectId: string | undefined,
    command: () => Parameters<PhosphorDropBridge['request']>[1]): Promise<void> {
    const doc = this.document();
    const work = this.queue.then(async () => {
      if (!current()) return;
      if (projectId && doc.projectId !== projectId) throw new Error('播放工程和当前 VJ 工程不同，未切换画面。');
      this.check(doc);
      const request = command();
      const answer = await this.bridge.request(doc.key, request);
      if (!current()) return;
      this.check(doc);
      if (request.op === 'locate' && !request.targets.length) cleared.parse(answer);
      else selected.parse(answer);
    });
    this.queue = work.catch(() => undefined); // Failure is returned to the caller. Later Cues remain independent.
    return work;
  }
}
