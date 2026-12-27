/**
 * Three r188 GLTFLoader treats extras.pivot as an array. The Studio r14 assets
 * used a boolean marker with the same name. Strip only that legacy marker
 * before parsing; binary chunks and all real transforms remain untouched.
 */
export function normalizeGlb(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) return bytes;
  const jsonLength = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== 0x4e4f534a || 20 + jsonLength > bytes.byteLength) return bytes;
  const text = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return bytes;
  }
  if (typeof parsed !== 'object' || parsed === null || !('nodes' in parsed)) return bytes;
  const nodes = (parsed as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return bytes;
  let changed = false;
  for (const node of nodes) {
    if (typeof node !== 'object' || node === null) continue;
    const extras = (node as { extras?: unknown }).extras;
    if (typeof extras !== 'object' || extras === null) continue;
    const record = extras as Record<string, unknown>;
    if (typeof record.pivot === 'boolean') {
      delete record.pivot;
      changed = true;
    }
  }
  if (!changed) return bytes;
  const encoded = new TextEncoder().encode(JSON.stringify(parsed));
  const padded = new Uint8Array(Math.ceil(encoded.byteLength / 4) * 4).fill(0x20);
  padded.set(encoded);
  const rest = bytes.subarray(20 + jsonLength);
  const output = new Uint8Array(20 + padded.byteLength + rest.byteLength);
  output.set(bytes.subarray(0, 12), 0);
  const outView = new DataView(output.buffer);
  outView.setUint32(8, output.byteLength, true);
  outView.setUint32(12, padded.byteLength, true);
  outView.setUint32(16, 0x4e4f534a, true);
  output.set(padded, 20);
  output.set(rest, 20 + padded.byteLength);
  return output;
}
