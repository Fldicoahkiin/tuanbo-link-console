import type { LinkObsInventory } from '@tb/core/link';

/** Include scenes that contain a Spout2 Capture through a group or another scene. */
export function spoutReceiverScenes(inventory: LinkObsInventory | null): ReadonlySet<string> {
  if (!inventory) return new Set();
  const containers = new Map<string, string[]>();
  for (const [parent, children] of Object.entries(inventory.sceneItems)) {
    for (const child of children) {
      const parents = containers.get(child);
      if (parents) parents.push(parent);
      else containers.set(child, [parent]);
    }
  }
  const pending = Object.keys(inventory.inputKinds).filter(name => inventory.inputKinds[name] === 'spout_capture');
  const visited = new Set(pending);
  while (pending.length > 0) {
    for (const parent of containers.get(pending.pop()!) ?? []) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      pending.push(parent);
    }
  }
  return new Set(inventory.scenes.filter(name => visited.has(name)));
}
