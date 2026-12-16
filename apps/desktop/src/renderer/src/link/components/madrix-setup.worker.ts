import { readMadrixSetup, type SetupImport } from '../view-models/madrix-setup';

export type ImportResponse = { result: SetupImport } | { error: string };
self.onmessage = async (event: MessageEvent<File>) => {
  let response: ImportResponse;
  try { response = { result: await readMadrixSetup(event.data) }; }
  catch (e) { response = { error: e instanceof Error ? e.message : String(e) }; }
  self.postMessage(response);
};
