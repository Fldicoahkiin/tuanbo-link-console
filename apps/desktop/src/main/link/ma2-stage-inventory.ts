import { stageInventorySchema, type StageCandidate, type StageFixture, type StageInventory, type StagePoint, type StagePositionChannel } from '@tb/schema';
import type { Element as XmlElement } from '@xmldom/xmldom';
import { parseMa2Xml, ma2XmlChildren as children, ma2XmlChild as child } from './ma2-timecode-xml';

function numeric(node: XmlElement, key: string): number {
  const raw = node.getAttribute(key);
  if (!raw?.trim() || !Number.isFinite(Number(raw))) throw new Error('控台导出的灯位数据缺少 ' + key);
  return Number(raw);
}
function point(node: XmlElement | null): StagePoint | null {
  return node ? { x: numeric(node, 'x'), y: numeric(node, 'y'), z: numeric(node, 'z') } : null;
}
type FixtureTypeInfo = Pick<StageFixture, 'positionAxes' | 'moduleClasses' | 'dimmerInstances' | 'rgbInstances' | 'motionAxes' | 'optics' | 'stripPixels' | 'openShutters'> & { mode: string; count?: number };
export function readStageFixtureType(show: string, number: number, xml: string): FixtureTypeInfo {
  const { root } = parseMa2Xml(xml);
  const type = child(root, 'FixtureType');
  if (child(root, 'Info')?.getAttribute('showfile')?.toLowerCase() !== show.toLowerCase() ||
      !type || numeric(type, 'index') + 1 !== number) throw new Error('导出的灯型与当前 Show 不一致');
  const modules = child(type, 'Modules');
  const instances = child(type, 'Instances');
  const mode = type.getAttribute('mode') ?? '';
  if (!modules || !instances) return { mode };
  const moduleList = children(modules, 'Module');
  const classes = new Map(moduleList.map(m => [numeric(m, 'index'), m.getAttribute('class')?.trim()]));
  const attributes = new Map(moduleList.map((module) => [
    numeric(module, 'index'), new Set(children(module, 'ChannelType').map((c) => c.getAttribute('attribute'))),
  ]));
  const parts = children(instances, 'Instance').map((part) => ({
    index: numeric(part, 'index'), module: numeric(part, 'module_index'), x: part.getAttribute('X'),
  })).sort((a, b) => a.index - b.index);
  if (moduleList.length !== attributes.size || parts.some((part, i) => part.index !== i || !attributes.has(part.module))) return { mode };
  const usedClasses = [...new Set(parts.map(part => classes.get(part.module)))];
  const completeClasses = usedClasses.filter((name): name is string => Boolean(name));
  const positionAxes = parts.flatMap((part) => (['PAN', 'TILT'] as const)
    .filter((axis) => attributes.get(part.module)!.has(axis))
    .map((attribute) => ({ attribute, ...(part.index > 0 && { instance: part.index + 1 }) })));
  const motionAxes = positionAxes.flatMap(axis => {
    const mod = parts[(axis.instance ?? 1) - 1]!.module;
    const m = moduleList.find(module => numeric(module, 'index') === mod)!;
    const channel = children(m, 'ChannelType').find(c => c.getAttribute('attribute') === axis.attribute)!;
    const functions = children(channel, 'ChannelFunction');
    if (functions.length !== 1) return [];
    const range = ['from', 'to', 'physfrom', 'physto'].map(k => functions[0]!.getAttribute(k)?.trim());
    if (range.some(v => !v || !Number.isFinite(Number(v)))) return [];
    const [from, to, a, b] = range.map(Number) as [number, number, number, number];
    if (from === to || a === b) return [];
    return [{ ...axis, low: Math.min(from, to), high: Math.max(from, to), unitsPerDegree: (to - from) / (b - a) }];
  });
  const rgbInstances = parts.flatMap(part => {
    const channels = attributes.get(part.module)!;
    return ['COLORRGB1', 'COLORRGB2', 'COLORRGB3'].every(axis => channels.has(axis))
      ? [{ instance: part.index + 1, white: channels.has('COLORRGB5') }] : [];
  });
  const head = moduleList.find(module => numeric(module, 'index') === parts[0]?.module);
  const openShutters = (head ? children(head, 'ChannelType') : []).flatMap(channel => {
    const attribute = channel.getAttribute('attribute');
    if (attribute !== 'SHUTTER' && attribute !== 'STROBE' && attribute !== 'SHUTTER1' && attribute !== 'SHUTTER2') return [];
    const open = children(channel, 'ChannelFunction').find(f => f.getAttribute('name')?.trim().toLowerCase() === 'open');
    if (!open) return [];
    return [{ attribute, value: (numeric(open, 'from') + numeric(open, 'to')) / 2 }] satisfies NonNullable<StageFixture['openShutters']>;
  });
  const optics = parts.flatMap(part => {
    const module = moduleList.find(m => numeric(m, 'index') === part.module)!;
    const angle = Number(module.getAttribute('beam_angle'));
    return module.getAttribute('beamtype') !== 'None' && angle > 0 && angle <= 180
      ? [{ instance: part.index + 1, angle }] : [];
  });
  const stripModule = moduleList.find(m => m.getAttribute('name') === 'Main Pixel RGBW');
  const strip = stripModule ? parts.filter(p => p.module === numeric(stripModule,'index')) : [];
  const ordered = strip.length === 12 && strip.every(p => p.x?.trim() && Number.isFinite(Number(p.x))) &&
    new Set(strip.map(p=>Number(p.x))).size === strip.length && attributes.get(strip[0]!.module)?.has('DIM');
  const stripPixels = ordered ? strip.sort((a,b)=>Number(a.x)-Number(b.x)).map(p=>p.index+1) : undefined;
  return { mode, count: parts.length, positionAxes, ...(openShutters.length && { openShutters }), ...(optics.length && { optics }), ...(rgbInstances.length && { rgbInstances }), ...(motionAxes.length && { motionAxes }),
    ...(stripPixels && { stripPixels }),
    ...(completeClasses.length && completeClasses.length === usedClasses.length && { moduleClasses: completeClasses }),
    dimmerInstances: parts.filter((p) => attributes.get(p.module)!.has('DIM')).map((p) => p.index + 1) };
}
function positionChannels(preset: XmlElement, known: Set<number>, unresolved: Set<number>, number: number): StagePositionChannel[] {
  const values = child(preset, 'Values');
  const channels = values && child(values, 'Channels');
  if (!channels) return [];
  return children(channels, 'PresetValue').flatMap((entry) => {
    const c = child(entry, 'Channel');
    const id = Number(c?.getAttribute('fixture_id'));
    const attribute = c?.getAttribute('attribute_name');
    const raw = entry.getAttribute('Value')?.trim();
    if (!c || !known.has(id) || (attribute !== 'PAN' && attribute !== 'TILT') || !raw) return [];
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      // onPC exports references such as DefaultLink alongside literal pan/tilt values.
      unresolved.add(number);
      return [];
    }
    const part = c.hasAttribute('subfixture_id') ? numeric(c, 'subfixture_id') : 0;
    if (!Number.isSafeInteger(part) || part < 0) throw new Error('控台位置预置中的灯具实例编号无效');
    return [{ id, attribute, ...(part > 1 && { instance: part }), value }];
  });
}
export function readDeskStageFiles(files: string[]) {
  let fixtures: string | undefined, groups: string | undefined, show: string | undefined;
  for (const xml of files) {
    const { root } = parseMa2Xml(xml);
    const name = child(root, 'Info')?.getAttribute('showfile');
    if (!name?.trim()) throw new Error('导出文件缺少 Show 名称，请从 onPC 重新导出。');
    if (show && name.toLowerCase() !== show.toLowerCase()) throw new Error('灯具和灯组来自不同的 Show，请重新选择。');
    show = name;
    const hasFixtures = children(root, 'Fixture').length > 0;
    const hasGroups = children(root, 'Group').some(g => child(g, 'Subfixtures'));
    if (hasFixtures && hasGroups) throw new Error('请分别导出 Fixture 和 Group。');
    if (hasFixtures && !fixtures) fixtures = xml;
    else if (hasGroups && !groups) groups = xml;
    else throw new Error('请选择一份 Fixture XML，另可同时选择一份 Group XML。');
  }
  if (!fixtures || !show) throw new Error('请选择含有灯号的 Fixture XML。');
  return { show, inventory: readStageInventory(show, fixtures, groups) };
}

export function readStageInventory(
  show: string,
  fixtures: string,
  groups?: string,
  layouts?: string,
  presets?: string,
): StageInventory {
  function root(xml: string) {
    const { root: r } = parseMa2Xml(xml);
    if (child(r, 'Info')?.getAttribute('showfile')?.toLowerCase() !== show.toLowerCase())
      throw new Error('导出期间切换了 Show，请重新打开');
    return r;
  }
  const lamps = children(root(fixtures), 'Fixture')
    .filter((n) => n.hasAttribute('fixture_id'))
    .map((n) => {
      const parts = children(n, 'SubFixture');
      const body = parts.find((p) => p.getAttribute('index') === '0');
      const pose = child(n, 'AbsolutePosition') ?? (body && child(body, 'AbsolutePosition'));
      const type = child(n, 'FixtureType');
      const number = type && Number(child(type, 'No')?.textContent);
      return {
        id: numeric(n, 'fixture_id'),
        name: n.getAttribute('name') ?? '',
        type: type?.getAttribute('name') ?? '',
        ...(number && Number.isSafeInteger(number) ? { typeNumber: number } : {}),
        patches: parts.flatMap((p) =>
          children(p, 'Patch').flatMap((patch) => children(patch, 'Address').map((a) => a.textContent ?? '')),
        ),
        instances: parts.length,
        position: point(pose ? child(pose, 'Location') : null),
        rotation: point(pose ? child(pose, 'Rotation') : null),
      };
    });
  if (!lamps.length) throw new Error('Show 里没有读到带 Fixture ID 的灯具');
  const known = new Set(lamps.map((f) => f.id));
  if (known.size !== lamps.length) throw new Error('灯号重复，请先在 onPC 核对配接');
  const candidates: StageCandidate[] = [];
  const warnings: string[] = [];
  if (groups)
    for (const group of children(root(groups), 'Group')) {
      const members = child(group, 'Subfixtures');
      const ids = members
        ? [
            ...new Set(
              children(members, 'Subfixture')
                .map((s) => Number(s.getAttribute('fix_id')))
                .filter((id) => known.has(id)),
            ),
          ]
        : [];
      if (ids.length)
        candidates.push({
          name: group.getAttribute('name') || 'Group ' + (numeric(group, 'index') + 1),
          ids,
          group: numeric(group, 'index') + 1,
          source: 'group',
        });
    }
  if (layouts)
    for (const group of children(root(layouts), 'Group')) {
      const data = child(group, 'LayoutData');
      if (!data) continue;
      const marks = Array.from(data.getElementsByTagName('LayoutSubFix'));
      const symbols = new Map<number, { x: number; y: number; count: number }>();
      for (const mark of marks) {
        const id = Number(child(mark, 'Subfixture')?.getAttribute('fix_id') ?? mark.getAttribute('fix_id'));
        if (!known.has(id)) continue;
        const sum = symbols.get(id) ?? { x: 0, y: 0, count: 0 };
        sum.x += numeric(mark, 'center_x');
        sum.y += numeric(mark, 'center_y');
        sum.count++;
        symbols.set(id, sum);
      }
      if (marks.length && !symbols.size) warnings.push('这个 Layout 的灯具符号无法对应到灯号');
      const points = Array.from(symbols, ([id, p]) => ({ id, x: p.x / p.count, y: p.y / p.count }));
      if (!points.length) continue;
      const xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      const count = (values: number[]) => new Set(values.map((v) => v.toFixed(1))).size;
      const axis = count(ys) <= count(xs) ? 'y' : 'x',
        along = axis === 'y' ? 'x' : 'y';
      const rows = new Map<string, typeof points>();
      const x0 = Math.min(...xs),
        y0 = Math.min(...ys),
        span = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 1);
      for (const p of points) {
        const key = p[axis].toFixed(1),
          row = rows.get(key) ?? [];
        row.push(p);
        rows.set(key, row);
      }
      for (const [key, row] of rows) {
        row.sort((a, b) => a[along] - b[along]);
        candidates.push({
          source: 'layout',
          layout: numeric(group, 'index') + 1,
          name: (group.getAttribute('name') || 'Layout') + ' · ' + key,
          ids: row.map((p) => p.id),
          sketch: row.map((p) => ({ id: p.id, x: (p.x - x0) / span, y: (p.y - y0) / span })),
        });
      }
    }
  const unresolved = new Set<number>();
  const positions = presets
    ? children(root(presets), 'Preset').map((p) => {
        const number = numeric(p, 'index') + 1;
        const channels = positionChannels(p, known, unresolved, number);
        return { number, name: p.getAttribute('name') || '', ...(channels.length && { channels }) };
      })
    : [];
  if (unresolved.size) warnings.push('位置预置 ' + [...unresolved].slice(0, 8).map(n => '2.' + n).join('、') +
    (unresolved.size > 8 ? ' 等' : '') + ' 中有灯具未导出具体角度。需要复用这些灯的落点时，请在 onPC 核对。');
  return stageInventorySchema.parse({ fixtures: lamps, candidates, presets: positions, warnings });
}

export function applyStageFixtureType(inventory: StageInventory, number: number, type: ReturnType<typeof readStageFixtureType> | undefined): void {
  for (const fixture of inventory.fixtures.filter((f) => f.typeNumber === number)) {
    if (!type) continue;
    fixture.mode = type.mode;
    if (type.count === fixture.instances) {
      fixture.moduleClasses = type.moduleClasses;
      fixture.dimmerInstances = type.dimmerInstances;
      fixture.stripPixels = type.stripPixels;
      fixture.positionAxes = type.positionAxes;
      fixture.rgbInstances = type.rgbInstances;
      fixture.motionAxes = type.motionAxes;
      fixture.optics = type.optics;
      fixture.openShutters = type.openShutters;
    }
  }
}
