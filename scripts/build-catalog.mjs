import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const check = process.argv.includes('--check');
const ROOT = process.cwd();
function readTable(file, sep, numeric, count) {
  const [header, ...lines] = readFileSync(resolve(ROOT, 'data/source', file), 'utf8')
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/);
  const fields = header.split(sep);
  if (lines.length !== count) throw new Error(`${file}: expected ${count} rows, got ${lines.length}`);
  const ids = new Set();
  return lines.map((line, i) => {
    const row = line.split(sep);
    if (row.length !== fields.length || ids.has(row[0])) throw new Error(`${file}: invalid row ${i + 2}`);
    ids.add(row[0]);
    return Object.fromEntries(
      fields.map((key, j) => {
        const value = numeric.includes(key) ? Number(row[j]) : row[j];
        if (typeof value === 'number' && !Number.isFinite(value))
          throw new Error(`${file}: ${key} row ${i + 2}`);
        return [key, value];
      }),
    );
  });
}
const items = readTable('original_items.tsv', '\t', ['ID'], 1984);
const weapons = readTable(
  'original_weapon_stats.csv',
  ',',
  'TypeId Level Rarity Damage FireRate ReloadTime Density BulletSpeed ClipSize Weight Range'.split(' '),
  387,
);
const ids = new Set(items.map((item) => item.ID));
if (weapons.some((g) => !ids.has(g.TypeId) || !g.ClipSize || !g.FireRate || g.BulletSpeed <= 0))
  throw new Error('Invalid weapon reference');
const output = resolve(ROOT, 'src/features/catalog/catalog.generated.json');
const next = JSON.stringify({ items, weapons }) + '\n';
if (check) {
  if (!existsSync(output) || readFileSync(output, 'utf8') !== next) {
    console.error('Catalog is stale. Run npm run data:build');
    process.exitCode = 1;
  } else console.log(`Catalog OK: ${items.length} items, ${weapons.length} weapons`);
} else {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, next);
  console.log(`Catalog generated: ${items.length} items, ${weapons.length} weapons`);
}
