import { crc32 } from 'node:zlib';

export const midiBlock = 7;
export const midiLimit = 32 * 1024 * 1024 + 128;
export function word(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

// Independent 4 KiB windows keep Lua expansion bounded, including overlapping copies.
export function packMidiRequest(data: Buffer): Buffer {
  if (data.length > midiLimit) throw new Error('控台数据太大，请分批同步');
  if (data.length <= 49) return data;
  const table = new Int32Array(16384).fill(-1);
  const out = Buffer.allocUnsafe(data.length + 135);
  out[0] = 90;
  out.writeUInt32BE(data.length, 1);
  let pos = 5;
  for (let start = 0; start < data.length; start += 4096) {
    const end = Math.min(start + 4096, data.length);
    let literal = start;
    const flush = (until: number) => {
      if (until === literal) return;
      out[pos++] = until - literal - 1;
      pos += data.copy(out, pos, literal, until);
      literal = until;
    };
    for (let i = start; i < end;) {
      if (pos >= data.length) return data;
      if (i + 4 <= end) {
        const key = data.readUInt32LE(i);
        const hash = Math.imul(key, 2654435761) >>> 18;
        const ref = table[hash]!;
        table[hash] = i;
        if (ref >= start && key === data.readUInt32LE(ref)) {
          flush(i);
          let length = 4;
          while (length < 131 && i + length < end && data[i + length] === data[ref + length]) length++;
          out[pos++] = length + 124;
          out.writeUInt16BE(i - ref, pos);
          pos += 2;
          i += length;
          literal = i;
          continue;
        }
      }
      if (++i - literal === 128) flush(i);
    }
    flush(end);
  }
  return pos < data.length ? out.subarray(0, pos) : data;
}

// Keep byte offsets exact even when an edit changes the length of a UTF-8 field.
export function changedRange(old: Buffer, desired: Buffer) {
  let start = 0, tail = 0;
  const shortest = Math.min(old.length, desired.length);
  while (start < shortest && old[start] === desired[start]) start++;
  while (tail < shortest - start && old[old.length - tail - 1] === desired[desired.length - tail - 1]) tail++;
  return { start, removed: old.length - start - tail, insert: desired.subarray(start, desired.length - tail) };
}

// A normal length starts with 0..2. Compact headers use a disjoint range and
// still cover the complete request (including the implicit page or job) with CRC32.
export function midiEnvelope(data: Buffer, nonce: Buffer, shortEdits = false): Buffer {
  const compact = (header: Buffer) => Buffer.concat([header, word(crc32(data, crc32(nonce)))]);
  if (shortEdits && data[0] === 82 && (data.length === 9 || data.length === 13)) {
    const target = data.readUInt32BE(5);
    if (target <= 99999 && data.readUInt32BE(1) === crc32(nonce)) {
      return compact(Buffer.from([(data.length === 9 ? 232 : 234) + (target >> 16), data[7]!, data[8]!]));
    }
  }
  // Short edits omit only values the desk already knows. Verify the
  // reconstructed target and read reference exactly as in a full-size frame.
  if (shortEdits && data[0] === 107 && data.length === 25) return compact(data.subarray(0, 17));
  const windowsSync = data[0] === 106;
  const sync = windowsSync || data[0] === 74;
  const start = sync ? 45 : 33;
  if (shortEdits && (sync || data[0] === 100 || data[0] === 68) && data.length >= start && data.length <= start + 4 &&
      data.readUInt32BE(start - 8) <= 65535 && data.readUInt32BE(start - 4) <= 255) {
    const header = Buffer.alloc(24);
    header[0] = (windowsSync ? 43 : sync ? 38 : data[0] === 100 ? 53 : 48) + data.length - start;
    data.copy(header, 1, 1, 17);
    data.copy(header, 17, start - 6, start - 4);
    header[19] = data[start - 1]!;
    data.copy(header, 20, start);
    return compact(header);
  }
  if (data.length === 5 && data[0] === 78) return compact(data.subarray(0, 3));
  if (data.length === 6 && data[0] === 102 && data[3]! >= 1 && data[3]! <= 90) {
    return compact(Buffer.from([128 + data[3]!, data[4]!, data[5]!]));
  }
  if (data.length < 20 && data[0] === 87) {
    const [verb, address, start, extra] = data.toString().split('\0');
    if (verb === 'Wfaders' && extra === undefined && address && start && /^[1-9]\d{0,3}$/.test(address) && /^(1|16|31|46|61|76)$/.test(start)) {
      const page = Number(address);
      return compact(Buffer.from([224 + (Number(start) - 1) / 15, page >> 8, page & 255]));
    }
  }
  const payload = Buffer.concat([word(data.length), data]);
  return Buffer.concat([payload, word(crc32(payload, crc32(nonce)))]);
}

// MA2 can reorder callbacks within one burst. Each note carries its own position.
export function* noteBlocks(bytes: Buffer): Generator<number[]> {
  for (let start = 0; start < bytes.length; start += midiBlock) {
    const notes: number[] = [];
    for (let i = 0; i < midiBlock; i++) {
      const byte = bytes[start + i] ?? 0;
      for (let j = 0; j < 4; j++) notes.push(notes.length * 4 + ((byte >> (6 - 2 * j)) & 3));
    }
    yield notes;
  }
}

const corrupt = () => new Error('控台 MIDI 回传不完整，无法确认结果。请检查两端接线后重新读取');
export class Ma2MidiFrame {
  private size = 0;
  private count = 0;
  private value = 0;
  private bits = 0;
  private bytes: number[] = [];

  add(cc: number, value: number): Buffer | undefined {
    if (!Number.isInteger(value) || value < 0 || value > 127) throw corrupt();
    if (this.size === 0) {
      if (cc !== 118 || value < 5 || value > 110) throw corrupt();
      this.size = value;
    } else if (cc === 119) {
      const raw = Buffer.from(this.bytes);
      if (value !== (this.count & 127) || raw.length !== this.size || this.value || this.bits >= 7) throw corrupt();
      const payload = raw.subarray(0, -4);
      if (crc32(payload) !== raw.readUInt32BE(payload.length)) throw corrupt();
      return payload;
    } else {
      if (cc !== 102 + (this.count++ & 15) || this.bytes.length >= this.size) throw corrupt();
      this.value = (this.value << 7) | value;
      this.bits += 7;
      if (this.bits >= 8) {
        this.bits -= 8;
        this.bytes.push(this.value >> this.bits);
        this.value &= (1 << this.bits) - 1;
      }
    }
    return undefined;
  }
}

// M7 seeds the same table in both encoders. Only byte-identical patterns use
// these ids. Other MA versions, labels and indentation still travel verbatim.
const xmlHeader = '<?xml version="#.#" encoding="utf-#"?>';
export const midiXmlLines = [
  xmlHeader, '\ufeff' + xmlHeader,
  '<?xml-stylesheet type="text/xsl" href="styles/timecode@sheet.xsl"?>',
  '<MA xmlns:xsi="http://www.w#.org/#/XMLSchema-instance" xmlns="http://schemas.malighting.de/grandma#/xml/MA" xsi:schemaLocation="http://schemas.malighting.de/grandma#/xml/MA http://schemas.malighting.de/grandma#/xml/#.#.#/MA.xsd" major_vers="#" minor_vers="#" stream_vers="#">',
  '\t<Timecode index="#" lenght="#" stop_status="Rewind" frame_format="# FPS" m_autostart="true" no_status_call="true">',
  '\t\t<Track index="#" active="true" expanded="true">',
  '\t\t\t\t<No>#</No>', '\t\t\t</Object>',
  '\t\t\t<SubTrack index="#">', '\t\t\t<SubTrack index="#" fader_command="Master">',
  '\t\t\t\t<Event index="#" time="#" fader_level="#" />',
  '\t\t\t\t<Event index="#" time="#" command="Temp" pressed="true" step="#" />',
  '\t\t\t\t<Event index="#" time="#" command="Temp" step="#" fade_overwrite="#" />',
  '\t\t\t\t<Event index="#" command="Goto" pressed="true" step="#">',
  '\t\t\t\t<Event index="#" time="#" command="Goto" pressed="true" step="#">',
  '\t\t\t\t<Event index="#" time="#" command="&lt;&lt;&lt;" pressed="true" step="#" fade_overwrite="#" />',
  '\t\t\t\t\t<Cue name="Cue #.#">', '\t\t\t\t\t<Cue name="Cue #">',
  '\t\t\t\t\t\t<No>#</No>', '\t\t\t\t\t</Cue>', '\t\t\t\t</Event>',
  '\t\t\t</SubTrack>', '\t\t</Track>', '\t</Timecode>', '</MA>'
].flatMap(line => ['\n', '\r\n'].map(end => Buffer.from(line.replaceAll('#', '\0') + end)));
const midiXmlSignature = crc32(Buffer.concat(midiXmlLines));

// Lossless XML line templates with varint decimal fields. No XML normalization.
export function unpackMidiReply(data: Buffer, baseline?: Buffer): Buffer {
  if (data[0] === 0) return data.subarray(1);
  if (data[0] === 2) {
    if (!baseline || data.length < 9) throw corrupt();
    const start = data.readUInt32BE(1), length = data.readUInt32BE(5);
    if (start + length > baseline.length) throw corrupt();
    return Buffer.concat([baseline.subarray(0, start), data.subarray(9), baseline.subarray(start + length)]);
  }
  const seeded = data[0] === 3;
  if ((!seeded && data[0] !== 1) || data.length < 5) throw corrupt();
  if (seeded && (data.length < 9 || data.readUInt32BE(5) !== midiXmlSignature)) throw corrupt();
  const size = data.readUInt32BE(1);
  if (size > midiLimit || size > data.length * 4096) throw corrupt();
  const out = Buffer.alloc(size);
  const lines: Buffer[] = seeded ? [...midiXmlLines] : [];
  let pos = seeded ? 9 : 5, at = 0;
  function integer(): number {
    let n = 0;
    for (let shift = 0; shift <= 28 && pos < data.length; shift += 7) {
      const v = data[pos++]!;
      n += (v & 127) * 2 ** shift;
      if (v < 128) return n;
    }
    throw corrupt();
  }
  while (pos < data.length) {
    const index = integer();
    if (!index) {
      const length = integer();
      if (!length || length + pos > data.length || lines.length >= 65536) throw corrupt();
      lines.push(data.subarray(pos, pos + length));
      pos += length;
    }
    const line = lines[(index || lines.length) - 1];
    if (!line || at + line.length > size) throw corrupt();
    for (const byte of line) {
      if (at >= size) throw corrupt();
      if (byte) out[at++] = byte;
      else {
        const digits = String(integer());
        if (at + digits.length > size) throw corrupt();
        at += out.write(digits, at);
      }
    }
  }
  if (at !== size) throw corrupt();
  return out;
}
