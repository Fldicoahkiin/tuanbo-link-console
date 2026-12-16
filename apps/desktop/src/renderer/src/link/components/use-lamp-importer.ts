import { useEffect, useRef, useState } from 'react';
import type { PixelMaterial, PixelTrack } from '@tb/schema';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { pixelMaterialLibrary, type MaterialEntry } from '../stores/pixel-material-library';
import { fitImportedMedia, importLampSource } from '../view-models/pixel-source-file';

export function useLampImporter(track: PixelTrack, run: (action: () => Promise<void>) => Promise<void>,
  selectMaterial: (value: PixelMaterial, key: string) => void, setEntries: (value: MaterialEntry[]) => void, setNotice: (text: string) => void, place: (media: PixelMaterial) => void, placeOnImport: boolean) {
  const [importName, setImportName] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function insertAsset(asset: PixelMaterial): void {
    const media = asset.video ?? asset.image;
    if (!media) throw new Error('这个素材没有可置入的图片或视频');
    place({ ...asset, mediaRect: asset.mediaRect ?? fitImportedMedia(track, media) });
  }
  function insertMedia(key: string): void {
    const selection = usePixelMaterialDraft.getState().draft;
    void run(async () => {
      const asset = await pixelMaterialLibrary.load(key);
      if (!mounted.current) return;
      if (selection !== usePixelMaterialDraft.getState().draft) throw new Error('画布已切换，请重新置入素材');
      insertAsset(asset);
    });
  }
  function importFiles(files: File[]): void {
    const selection = usePixelMaterialDraft.getState().draft;
    void run(async () => {
      try {
        for (const file of files) {
          if (!mounted.current) break;
          setImportName(file.name);
          const material = await importLampSource(file, track.width, track.height);
          const id = await pixelMaterialLibrary.save(material, 'media:' + crypto.randomUUID());
          const entries = await pixelMaterialLibrary.list();
          if (!mounted.current) break;
          setEntries(entries);
          if (placeOnImport && files.length === 1 && !/\.tblamp$/i.test(file.name)) {
            if (selection !== usePixelMaterialDraft.getState().draft) {
              setNotice('已导入到素材库。画布已切换，可从「已导入」置入素材。'); break;
            }
            insertAsset(material);
          } else selectMaterial(material, id);
          setNotice('已导入 ' + file.name);
        }
      } finally { if (mounted.current) setImportName(''); }
    });
  }
  return { importName, importFiles, insertMedia };
}
