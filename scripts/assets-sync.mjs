import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ASSET_ROOT, MANIFEST_MODULE, manifestModule, scanAssets, stableManifest } from './lib/assets.mjs';

const manifest = scanAssets();
writeFileSync(join(ASSET_ROOT, 'manifest.json'), stableManifest(manifest));
mkdirSync(dirname(MANIFEST_MODULE), { recursive: true });
writeFileSync(MANIFEST_MODULE, manifestModule(manifest));
console.log(`Assets synced: ${Object.keys(manifest).length} entries`);
