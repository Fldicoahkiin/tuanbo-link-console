import { runMa2GuardedLua } from './ma2-lua-command';
import { readMa2ShowSource } from './ma2-show-probe';
import { deskExport, type ReadDesk } from './ma2-stage-export';
import { readStageInventory } from './ma2-stage-inventory';
import type { Ma2Telnet } from './ma2-telnet';

/** Only export the active Show. A local model contributes positions, never patch groups or presets. */
export async function readDeskStation(connection: Pick<Ma2Telnet, 'command'>, current: () => void, source: 'station' | 'model') {
  current();
  const before = await readMa2ShowSource(connection);
  if (!before.show) throw new Error('请先在 MA2 打开 Show。');
  const desk: ReadDesk = {
    ...before, connection, current,
    run: script => runMa2GuardedLua(connection, script, current),
    // Finish removing our unique temporary export on this same line even if the operator left the page.
    cleanup: script => runMa2GuardedLua(connection, script, () => undefined)
  };
  const fixtures = await deskExport(desk, 'Fixture 1 Thru 99999');
  const groups = source === 'station' ? await deskExport(desk, 'Group 1 Thru 9999') : undefined;
  current();
  const after = await readMa2ShowSource(connection);
  current();
  if (before.show !== after.show || before.generation !== after.generation || before.version !== after.version)
    throw new Error('读取期间 MA2 的 Show 或连接已变化，请重新读取。');
  const inventory = readStageInventory(before.show, fixtures, groups);
  if (groups === '') inventory.warnings.push('控台未导出灯组，本次只有灯具和配接。');
  return { show: before.show, inventory };
}
