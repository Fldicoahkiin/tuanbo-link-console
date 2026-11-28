/** Some onPC executables have no version resource. Only trust the installer's
 * named parent folder, never a version number elsewhere in the path. */
export function onpcFolderVersion(path: string | null): string | null {
  return /(?:^|[\\/])grandma2 onpc (\d+\.\d+\.\d+(?:\.\d+)?)[\\/]gma2onpc\.exe(?:\.exe)?$/i.exec(path ?? '')?.[1] ?? null;
}
