import { randomBytes } from 'node:crypto';
import type { Ma2Telnet } from './ma2-telnet';
import { readNativeCueChunks } from './ma2-native-library';
import { inspectMa2TimecodeXml, referencedMa2Sequences, type Ma2XmlReport } from './ma2-timecode-xml';

export type Ma2CatalogPage = Map<number, { xml: string; verified?: string; report?: Ma2XmlReport; referenceError?: Error } | Error>;

/** Resolve the union of referenced sequences between the two live Timecode reads. */
export async function readMa2CatalogPage(connection: Pick<Ma2Telnet, 'command'>, numbers: readonly number[], gate: () => void, prefetch: ((refs: number[]) => Promise<void>) | null, measure: (bytes: number, elapsedMs: number) => void): Promise<Ma2CatalogPage> {
  const firstPrefix = `TBLINK_CUES_${randomBytes(16).toString('hex')}:`;
  const read = async (targets: readonly number[], first?: Ma2CatalogPage) => {
    gate();
    const prefix = first ? `TBLINK_CUES_${randomBytes(16).toString('hex')}:` : firstPrefix;
    const command = `Lua "TBLINK_CATALOG_XML('${prefix}',{${targets.join(',')}}${first ? `,'${firstPrefix}'` : ''})"`;
    const started = performance.now();
    const response = await connection.command(command, text => readNativeCueChunks(text, prefix), gate);
    gate();
    measure(Buffer.byteLength(response), performance.now() - started);
    if (response.startsWith('error:')) throw new Error(`控台读取时间线失败：${Buffer.from(response.slice(6), 'hex').toString('utf8')}`);
    const rows = response.split('/');
    if (rows.length !== targets.length) throw new Error('控台返回的时间线数量对不上');
    const page: Ma2CatalogPage = new Map();
    for (const [i, target] of targets.entries()) {
      const row = rows[i]!;
      const comma = row.indexOf(',');
      if (comma < 0 || row.slice(0, comma) !== String(target)) throw new Error('控台返回的时间线编号对不上');
      const value = row.slice(comma + 1);
      if (value === 'large') continue; // The existing streaming reader handles larger objects.
      const original = first?.get(target);
      if (value === 'same' && original && !(original instanceof Error)) page.set(target, original);
      else if (!value.length || value.length % 2 || /[^a-f0-9]/.test(value)) page.set(target, new Error(`无法读取控台时间线 ${target}`));
      else page.set(target, { xml: Buffer.from(value, 'hex').toString('utf8') });
    }
    return page;
  };
  const page = await read(numbers);
  if (!prefetch) return page;
  const references = new Set<number>();
  const toVerify: number[] = [];
  for (const [target, entry] of page) {
    if (entry instanceof Error) continue;
    try {
      entry.report = inspectMa2TimecodeXml(entry.xml);
      const refs = referencedMa2Sequences(entry.report);
      if (refs.length) toVerify.push(target);
      for (const ref of refs) references.add(ref);
    } catch (error) { entry.referenceError = error instanceof Error ? error : new Error(String(error)); }
  }
  if (toVerify.length) {
    await prefetch([...references]);
    const second = await read(toVerify, page);
    for (const target of toVerify) {
      const entry = page.get(target);
      const checked = second.get(target);
      if (!entry || entry instanceof Error) continue;
      if (checked instanceof Error) entry.referenceError = checked;
      else if (checked) entry.verified = checked.xml;
    }
  }
  return page;
}
