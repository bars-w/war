import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  ASSET_DIRS,
  ASSET_ROOT,
  MANIFEST_MODULE,
  manifestModule,
  scanAssets,
  stableManifest,
} from './lib/assets.mjs';

const errors = [];
const manifest = scanAssets();
if (!existsSync(join(ASSET_ROOT, 'manifest.json')))
  errors.push('public/assets/manifest.json is missing; run npm run assets:sync');
else if (readFileSync(join(ASSET_ROOT, 'manifest.json'), 'utf8') !== stableManifest(manifest))
  errors.push('public manifest is stale; run npm run assets:sync');
if (!existsSync(MANIFEST_MODULE)) errors.push(`${MANIFEST_MODULE} is missing; run npm run assets:sync`);
else if (readFileSync(MANIFEST_MODULE, 'utf8') !== manifestModule(manifest))
  errors.push('typed manifest is stale; run npm run assets:sync');

for (const dir of ASSET_DIRS) {
  for (const [id, entry] of Object.entries(manifest)) {
    if (!id.startsWith(dir + '/')) continue;
    const bytes = readFileSync(join('public', entry.path));
    if (bytes.length !== entry.size) errors.push(`${entry.path}: size changed during validation`);
    if (entry.path.endsWith('.glb.gz')) {
      try {
        const unpacked = gunzipSync(bytes);
        if (unpacked.subarray(0, 4).toString('ascii') !== 'glTF')
          errors.push(`${entry.path}: not a GLB after gunzip`);
      } catch (error) {
        errors.push(`${entry.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

if (errors.length) {
  for (const error of errors) console.error('assets:check:', error);
  process.exitCode = 1;
} else {
  console.log(`Assets OK: ${Object.keys(manifest).length} entries, gzip/GLB verified`);
}
