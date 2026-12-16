import { open, stat } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { parser } from 'stream-json';
import { assertReadableProjectVersion } from '@tb/schema';

type Destination = { version: number; identity: string };
const versionKey = 'schemaVersion';
const identities = new Map<string, number>();
const verifiedContents = new Map<string, { bytes: bigint; version: number }>();

function remember<T>(cache: Map<string, T>, key: string, value: T): void {
  cache.set(key, value);
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
}

/** Only texts that passed the full project parser enter this cache. A renamed or
 * copied file can reuse its version only if its entire content matches. */
export function rememberProjectContent(text: string, version: number): void {
  if (text.length < 65_536) return;
  const hash = createHash('sha256');
  let bytes = 0;
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 65_536, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end++;
    const chunk = Buffer.from(text.slice(start, end));
    hash.update(chunk); bytes += chunk.byteLength;
    start = end;
  }
  remember(verifiedContents, hash.digest('hex'), { bytes: BigInt(bytes), version });
}

function identity(file: BigIntStats): string {
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** Read only the root version, regardless of key order. A packed lighting sequence
 * can occupy most of a project. Neither keys nor scalar values are buffered by the parser. */
export async function inspectProjectDestination(path: string): Promise<Destination | null> {
  const file = await open(path, 'r').catch((error: unknown) => { if (missing(error)) return null; throw error; });
  if (!file) return null;
  try {
    const metadata = await file.stat({ bigint: true }), stamp = identity(metadata);
    if (metadata.ino !== 0n && identities.has(stamp)) return { identity: stamp, version: identities.get(stamp)! };
    if ([...verifiedContents.values()].some(known => known.bytes === metadata.size)) {
      const hash = createHash('sha256');
      await pipeline(file.createReadStream({ start: 0, autoClose: false }), hash);
      const known = verifiedContents.get(hash.digest('hex'));
      if (known !== undefined) {
        if (metadata.ino !== 0n && identity(await file.stat({ bigint: true })) === stamp) remember(identities, stamp, known.version);
        return { identity: stamp, version: known.version };
      }
    }
    const tokens = parser({ packValues: false });
    let depth = 0, version = 0, key: string | null = null, number: string | null = null;
    let readingVersion = false;
    tokens.on('data', (token: { name: string; value?: string }) => {
      switch (token.name) {
        case 'startObject': case 'startArray': depth++; readingVersion = false; break;
        case 'endObject': case 'endArray': depth--; break;
        case 'startKey': key = depth === 1 ? '' : null; readingVersion = false; break;
        case 'stringChunk':
          if (key !== null) { key += token.value; if (!versionKey.startsWith(key)) key = null; }
          break;
        case 'endKey': readingVersion = key === versionKey; key = null; break;
        case 'startNumber': number = readingVersion ? '' : null; break;
        case 'numberChunk':
          if (number !== null && number.length <= 64) number += token.value;
          break;
        case 'endNumber':
          if (number !== null) version = Math.max(version, number.length > 64 ? Infinity : Number(number));
          number = null; readingVersion = false; break;
      }
    });
    try { await pipeline(file.createReadStream({ start: 0, autoClose: false }), tokens); }
    catch (error) {
      // A corrupt existing document is treated as legacy so the original
      // upgrade confirmation and backup still apply. Disk read errors must surface.
      if (!(error instanceof Error && error.message.startsWith('Parser '))) throw error;
      assertReadableProjectVersion(version);
      return { identity: stamp, version: 0 };
    }
    assertReadableProjectVersion(version);
    if (metadata.ino !== 0n && identity(await file.stat({ bigint: true })) === stamp) remember(identities, stamp, version);
    return { version, identity: stamp };
  } finally { await file.close(); }
}

/** Recheck after the temporary file has been flushed, including before each Windows rename retry. */
export async function verifyProjectDestination(path: string, inspected: Destination | null): Promise<void> {
  const current = await stat(path, { bigint: true }).catch((error: unknown) => { if (missing(error)) return null; throw error; });
  if (!current && !inspected) return;
  if (current && inspected?.identity === identity(current)) {
    if (current.ino === 0n) await inspectProjectDestination(path);
    return;
  }
  await inspectProjectDestination(path);
  throw new Error('保存期间，目标工程文件在其他地方发生了变化。请重新打开核对，或用其他文件名另存当前工程。');
}
