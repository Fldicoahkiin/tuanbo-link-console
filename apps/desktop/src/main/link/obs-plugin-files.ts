// Fixed installation targets shared by normal and elevated setup. Publish the decoder before its loader.
export const obsPluginFiles = [
  { module: 'tblink-realtime-preview', name: 'tblink-realtime-preview.dll', directory: 'native-preview' },
  { module: 'tblink-media-source', name: 'tblink-vision.tbdll', directory: 'media-source' },
  { module: 'tblink-media-source', name: 'tblink-media-ffmpeg62.tbdll', directory: 'media-source' },
  { module: 'tblink-media-source', name: 'tblink-media-source.dll', directory: 'media-source' }
] as const;

export type ObsPluginName = typeof obsPluginFiles[number]['name'];
export type ObsPluginSource = { name: ObsPluginName; source: string };
export type ObsPluginInstall = ObsPluginSource & { sha256: string };

export function obsPluginModule(name: ObsPluginName): string {
  const file = obsPluginFiles.find(candidate => candidate.name === name);
  if (!file) throw new Error('OBS 组件文件名无法识别');
  return file.module;
}
