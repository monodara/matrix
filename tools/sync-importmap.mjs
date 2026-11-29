/**
 * tools/sync-importmap.mjs
 * 把 src/config.js 的 THREE_VERSION 作为唯一版本来源，同步/校验所有 HTML 入口的 importmap。
 *
 *   node tools/sync-importmap.mjs           写入（把各入口的版本改为配置值）
 *   node tools/sync-importmap.mjs --check   只读校验，发现不一致时退出码 1（供 CI 使用）
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CONFIG_FILE = join(ROOT, 'src', 'config.js');
const checkOnly = process.argv.includes('--check');

const configSource = readFileSync(CONFIG_FILE, 'utf8');
const match = configSource.match(/export\s+const\s+THREE_VERSION\s*=\s*['"]([^'"]+)['"]/);
if (!match) {
  console.error('[importmap] 无法从 src/config.js 读取 THREE_VERSION');
  process.exit(1);
}
const version = match[1];

const entries = readdirSync(ROOT)
  .filter((name) => /^index-.*\.html$/.test(name))
  .sort();

let mismatches = 0;
for (const name of entries) {
  const file = join(ROOT, name);
  const source = readFileSync(file, 'utf8');
  const updated = source.replace(/three@\d+\.\d+\.\d+/g, `three@${version}`);
  if (updated === source) continue;
  mismatches++;
  if (checkOnly) {
    console.error(`[importmap] ${name}: 版本与 src/config.js 的 ${version} 不一致`);
  } else {
    writeFileSync(file, updated, 'utf8');
    console.log(`[importmap] ${name}: 已同步到 three@${version}`);
  }
}

if (checkOnly) {
  if (mismatches) {
    console.error(`[importmap] ${mismatches} 个入口版本不一致；运行 node tools/sync-importmap.mjs 修复`);
    process.exit(1);
  }
  console.log(`[importmap] ${entries.length} 个入口版本一致：three@${version}`);
} else {
  console.log(`[importmap] 已检查 ${entries.length} 个入口；配置版本 three@${version}`);
}
