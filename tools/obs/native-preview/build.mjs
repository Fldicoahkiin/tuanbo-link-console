import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { obsCompiler, run } from './compiler.mjs';
const root = dirname(fileURLToPath(import.meta.url));
const compiler = await obsCompiler();
run(compiler, ['cc', '-target', 'x86_64-windows-gnu', '-shared', '-O2', '-Wall', '-Wextra', join(root, 'preview.c'), '-ladvapi32', '-o', join(root, 'tblink-realtime-preview.dll')]);

