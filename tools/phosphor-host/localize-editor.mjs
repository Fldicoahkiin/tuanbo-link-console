// Apply the additional UI catalog to the pinned upstream checkout. Engine IDs and parameter keys stay intact.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const base = join(process.argv[2], 'crates');
const file = join(base, 'phosphor/lang/zh-CN.json');
const original = JSON.parse(await readFile(file, 'utf8'));
const extra = JSON.parse(await readFile(new URL('./zh-CN-extra.json', import.meta.url), 'utf8'));
const translated = { ...original, ...extra };
const slots = value => (value.match(/\{\d+\}/g) ?? []).sort().join(',');
for (const [key, value] of Object.entries(extra)) {
  if (!value.trim() || slots(value) !== slots(key)) throw new Error('翻译参数不匹配 ' + key);
}
const names = async (relative, pattern) => [...(await readFile(join(base, relative), 'utf8')).matchAll(pattern)].map(match => match[1]);
const templates = await names('phosphor-engine/src/model/templates.rs', /^\s*\("([^"]+)", "/gm);
const editorTemplates = await names('phosphor-engine/src/custom.rs', /^        name: "([^"]+)"/gm);
const quick = (await names('phosphor/src/app/quick.rs', /Quick::\w+ => "([^"]+)"/g)).slice(0, 7);
if (templates.length !== 6 || editorTemplates.length !== 11 || quick.length !== 7) throw new Error('请核对工程模板、着色器模板和快捷画面');
const presets = await names('phosphor-engine/src/model/shader_presets.rs', /^\s*b\("[^"]+", "([^"]+)"/gm);
const shaders = await names('phosphor-engine/src/shaders.rs', /ShaderDesc\s*\{\s*id:\s*"[^"]+",\s*name:\s*"([^"]+)"/g);
const looks = await names('phosphor/src/presets.rs', /\("([^"]+)", (?:include_str!|r#")/g);
const visualizers = await names('gamp-vis/src/presets.rs', /name: "([^"]+)"/g);
const stores = await names('phosphor/src/presets.rs', /folder: "([^"]+)"/g);
if (visualizers.length !== 25 || stores.length !== 9) throw new Error('请核对 G-Drop 和个人预设目录');
if (presets.length !== 98 || shaders.length !== 82 || looks.length !== 5) throw new Error('请核对 v0.5.43 的内置预设');
for (const key of [...presets, ...shaders, ...looks, ...visualizers, ...templates, ...editorTemplates, ...quick]) {
  if (!translated[key] || translated[key] === key) throw new Error('缺少中文名称 ' + key);
}
await writeFile(file, JSON.stringify(translated, null, 2) + '\n');
console.log('已核对 ' + presets.length + ' 个参数预设、' + shaders.length + ' 个内置效果与生成器和 ' + looks.length + ' 个画面与调制器预设、25 个音频可视化预设和 9 类个人预设');
