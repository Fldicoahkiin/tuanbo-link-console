import { parentPort } from 'node:worker_threads';
import { z } from 'zod';
import { hashFile } from './media-digest';

const port = parentPort;
if (!port) throw new Error('素材校验未连接到联动台');
const request = z.object({ id: z.number().int().positive(), path: z.string().min(1) }).strict();
port.on('message', (value: unknown) => {
  const { id, path } = request.parse(value);
  void hashFile(path).then(
    digest => port.postMessage({ id, digest }),
    (error: unknown) => port.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  );
});
