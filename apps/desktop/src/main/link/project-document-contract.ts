import { z } from 'zod';
import { linkFilePathSchema, projectDocumentTextSchema, schemaVersion3ReasonSchema } from '@tb/schema';

const envelope = { version: z.literal(1), id: z.number().int().positive() };
const packageSource = { source: linkFilePathSchema.nullable(), content: projectDocumentTextSchema };
export const projectDocumentRequestSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelope, kind: z.literal('inspect-package'), ...packageSource }).strict(),
  z.object({ ...envelope, kind: z.literal('pack'), ...packageSource, path: linkFilePathSchema, approved: z.array(linkFilePathSchema) }).strict(),
  z.object({ ...envelope, kind: z.literal('unpack'), path: linkFilePathSchema, folder: linkFilePathSchema }).strict(),
  z.object({ ...envelope, kind: z.literal('open'), path: linkFilePathSchema }).strict(),
  /** `replaceOlderFormat`: the operator agreed to save over a file that only older releases open ('check-save'). */
  z.object({ ...envelope, kind: z.literal('save'), path: linkFilePathSchema, content: projectDocumentTextSchema, backupOriginal: z.boolean(), replaceOlderFormat: z.boolean() }).strict(),
  /** Before a save: would it turn a file 0.5.8 and earlier open into one they cannot? */
  z.object({ ...envelope, kind: z.literal('check-save'), path: linkFilePathSchema, content: projectDocumentTextSchema }).strict(),
  /** A validated copy outside the project file: no upgrade backups, no merge with other saves of that file. */
  z.object({ ...envelope, kind: z.literal('copy'), path: linkFilePathSchema, content: projectDocumentTextSchema }).strict(),
  z.object({ ...envelope, kind: z.literal('inspect'), content: projectDocumentTextSchema }).strict()
]);
export const projectDocumentResponseSchema = z.discriminatedUnion('kind', [
  z.object({ ...envelope, kind: z.literal('package-inspected'), name: z.string().min(1), external: z.array(linkFilePathSchema) }).strict(),
  z.object({ ...envelope, kind: z.literal('packed') }).strict(),
  z.object({ ...envelope, kind: z.literal('unpacked'), path: linkFilePathSchema }).strict(),
  z.object({ ...envelope, kind: z.literal('copying-video') }).strict(),
  z.object({ ...envelope, kind: z.literal('opened'), content: projectDocumentTextSchema, upgraded: z.boolean() }).strict(),
  /** `keptOlderFormat`: the backup of the older-format file this save kept beside it. */
  z.object({ ...envelope, kind: z.literal('saved'), keptOlderFormat: z.string().min(1).max(32768).optional() }).strict(),
  /** `olderFormat`: the file is one older releases open and the content is not; its backup would get this name, and
   * `reasons` is what in the content needs the new format (`schemaVersion3Reasons`). */
  z.object({ ...envelope, kind: z.literal('save-checked'), olderFormat: z.object({ backupName: z.string().min(1).max(4096),
    pictureEffects: z.union([z.boolean(), z.literal('expanded'), z.literal('camera'), z.literal('combined'), z.literal('phosphor'), z.literal('choreography'), z.literal('cards')]).optional(), reasons: z.array(schemaVersion3ReasonSchema).max(3) }).strict().nullable() }).strict(),
  z.object({ ...envelope, kind: z.literal('inspected'), name: z.string().min(1) }).strict(),
  z.object({ ...envelope, kind: z.literal('error'), error: z.string().min(1).max(8192) }).strict()
]);
export type ProjectDocumentRequest = z.infer<typeof projectDocumentRequestSchema>;
export type ProjectDocumentResponse = z.infer<typeof projectDocumentResponseSchema>;
export type OlderFormatCheck = Extract<ProjectDocumentResponse, { kind: 'save-checked' }>['olderFormat'];
