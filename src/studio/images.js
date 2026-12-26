// esbuild expands this glob to embedded image data, including both finishes.
export function studioImage(key) {
  return require("../../art/studio/" + key + ".png");
}
