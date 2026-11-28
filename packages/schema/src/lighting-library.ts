import { z } from 'zod';
import { ma2CueValueEditsSchema, cueAttributeNamesSchema, lightingTemplateTrackSchema } from './lighting';
import { ma2RenameRecordSchema } from './ma2-rename';
import { ma2LayoutSettingsSchema } from './ma2-layout';

export const lightingCategorySchema = z.object({
  id: z.string().min(1), name: z.string().min(1).max(64),
  parentId: z.string().min(1).optional(),
  custom: z.boolean().optional(),
  section: z.enum(['front', 'rim', 'effect']),
  view: z.enum(['music', 'shape', 'beat']).optional(),
  beats: z.number().finite().positive().max(32).optional(),
  tone: z.enum(['bright', 'middle', 'dark']).optional(),
  people: z.number().int().positive().optional(),
  zone: z.enum(['front', 'middle', 'back']).optional()
}).strict();
export const lightingLibraryEntrySchema = z.object({
  id: z.string().min(1), name: z.string().trim().min(1).max(512), originalName: z.string(),
  revision: z.number().int().positive(), kind: z.enum(['single', 'sequence', 'combination']),
  categoryIds: z.array(z.string().min(1)), favorite: z.boolean(),
  autoCategoryIds: z.array(z.string().min(1)).optional(),
  source: z.object({ endpoint: z.string(), show: z.string(), verified: z.boolean() }).strict(),
  track: lightingTemplateTrackSchema,
  members: z.array(z.object({ valueEdits: ma2CueValueEditsSchema.optional(), attributes: cueAttributeNamesSchema.optional(), includeTracking: z.boolean().optional(), name: z.string(), sequence: z.number().int().positive(), cue: z.string().regex(/^\d+(?:\.\d+)?$/), executor: z.union([z.literal(''), z.string().regex(/^[1-9]\d*\.[1-9]\d*$/)]), delayMs: z.number().finite().nonnegative() }).strict()).optional()
}).strict();
const selectionZone = z.enum(['front','middle','back']);
export const lightingLibrarySelectionsSchema = z.object({
  bright:z.object({people:z.union([z.literal(3),z.literal(7),z.literal(12)]),zone:selectionZone}).strict(),
  middle:z.object({people:z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(7)]),zone:selectionZone}).strict(),
  dark:z.object({people:z.literal(1),zone:selectionZone}).strict(),
  rim:z.object({people:z.union([z.literal(1),z.literal(3),z.literal(7),z.literal(12)]),zone:selectionZone}).strict()
}).strict();
export const lightingLibraryViewSchema = z.object({section:z.enum(['front','rim','effect']),tone:z.enum(['bright','middle','dark']),people:z.number().int().positive(),zone:z.enum(['front','middle','back']),view:z.enum(['music','shape']),effectCategory:z.string(),scope:z.enum(['category','all','favorites','unclassified']),query:z.string().max(512),selections:lightingLibrarySelectionsSchema.optional()}).strict();
export const lightingUserLibrarySchema = z.object({
  navigation: z.array(z.object({ id: z.string().min(1), display: z.enum(['common', 'more', 'hidden']) }).strict()).optional(),
  consoleWorkspace: ma2LayoutSettingsSchema.optional(),
  consoleRenames: z.array(ma2RenameRecordSchema).optional(),
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]), categories: z.array(lightingCategorySchema), entries: z.array(lightingLibraryEntrySchema), view:lightingLibraryViewSchema.optional(),
  hiddenConsoleCues: z.array(z.object({ endpoint:z.string(), show:z.string(), sequence:z.number().int().positive(), cue:z.string(), kind:z.enum(['single','sequence']) }).strict()).optional()
}).strict().superRefine((library, context) => {
  const categories = new Set(library.categories.map(value => value.id));
  if (library.navigation && new Set(library.navigation.map(value => value.id)).size !== library.navigation.length) context.addIssue({ code: 'custom', message: '灯光菜单项重复' });
  if (categories.size !== library.categories.length || new Set(library.entries.map(value => value.id)).size !== library.entries.length) context.addIssue({ code: 'custom', message: '灯光分类或素材 ID 重复' });
  // v2 was a development format containing the retired preset folder tree.
  if (library.version === 1 && library.categories.some(category => category.parentId !== undefined)) {
    context.addIssue({ code: 'custom', message: '分类需要放在同一级' });
  }
  if (library.version === 3) {
    const byId = new Map(library.categories.map(category => [category.id, category]));
    const root = byId.get(defaultEffectCategoryId);
    if (!root || root.name !== lightingLibraryRootName || root.parentId) context.addIssue({ code: 'custom', message: '素材库根目录无效' });
    const checked = new Set<string>();
    for (const category of library.categories) {
      let node = category;
      const path = new Set<string>();
      while (node.parentId && !checked.has(node.id)) {
        const parent = byId.get(node.parentId);
        if (!parent || path.has(node.id) || parent.id.startsWith('attribute:') || parent.id === presetEffectsCategoryId) {
          context.addIssue({ code: 'custom', message: '素材文件夹层级无效' });
          break;
        }
        path.add(node.id);
        node = parent;
      }
      for (const id of path) checked.add(id);
    }
  }
  for (const entry of library.entries) if (entry.categoryIds.some(id => !categories.has(id))) context.addIssue({ code: 'custom', message: '灯光素材引用不存在的分类' });
});
export type LightingCategory = z.infer<typeof lightingCategorySchema>;
export type LightingLibraryEntry = z.infer<typeof lightingLibraryEntrySchema>;
export type LightingUserLibrary = z.infer<typeof lightingUserLibrarySchema>;

export const defaultEffectCategoryId = 'section:effect';
export const presetEffectsCategoryId = 'workbench:preset-effects';
export const lightingLibraryRootName = '素材库';
export function createLightingUserLibrary(): LightingUserLibrary {
  return { version: 1, categories: [{ id: defaultEffectCategoryId, name: lightingLibraryRootName, section: 'effect', custom: true }], entries: [] };
}
