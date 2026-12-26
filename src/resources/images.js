import manifest from "../../.generated/manifest.json" with { type: "json" };
export function url(id) {
  if (!manifest[id]) throw Error("Unknown asset: " + id);
  return new URL(manifest[id].path, document.baseURI).href;
}
export function studioImage(key) {
  return url("icons/" + key);
}
