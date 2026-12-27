import { ASSET_MANIFEST as manifest } from '../assets/manifest.generated';
import type { AssetManifestEntry } from '../assets/manifest.generated';

const assets: Readonly<Record<string, AssetManifestEntry>> = manifest;

export function url(id: string): string {
  const entry = assets[id];
  if (!entry) throw Error('Unknown asset: ' + id);
  return new URL(entry.path + '?v=' + entry.hash.slice(0, 12), document.baseURI).href;
}

export function studioImage(key: string): string {
  return url('icons/' + key);
}
