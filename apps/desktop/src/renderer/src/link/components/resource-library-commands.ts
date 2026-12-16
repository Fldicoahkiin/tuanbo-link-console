import { addMediaFolderCommand, moveMediaAssetCommand, moveMediaFolderCommand, removeMediaAssetCommand, removeMediaFolderCommand,
  renameMediaAssetCommand, renameMediaFolderCommand, type LinkCommand } from '@tb/core/link';

export function resourceLibraryCommands(run: (command: LinkCommand) => boolean, onRemoved: (id: string) => void) {
  return {
    onAddFolder: (name: string, parentId: string | null) => run(addMediaFolderCommand({ id: crypto.randomUUID(), name, parentId })),
    onRenameFolder: (id: string, name: string) => run(renameMediaFolderCommand(id, name)),
    onMoveFolder: (id: string, parentId: string | null) => run(moveMediaFolderCommand(id, parentId)),
    onRemoveFolder: (id: string) => run(removeMediaFolderCommand(id)),
    onRenameAsset: (id: string, name: string) => run(renameMediaAssetCommand(id, name)),
    onMoveAsset: (id: string, folderId: string | null) => run(moveMediaAssetCommand(id, folderId)),
    onRemoveAsset: (id: string) => { if (run(removeMediaAssetCommand(id))) onRemoved(id); }
  };
}
