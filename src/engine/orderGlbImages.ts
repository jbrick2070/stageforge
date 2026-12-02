interface BufferView {
  byteOffset?: number;
  byteLength: number;
}

interface BufferViewReference {
  bufferView?: number;
}

interface GlbJson {
  buffers?: { byteLength: number }[];
  bufferViews?: BufferView[];
  images?: BufferViewReference[];
  accessors?: (BufferViewReference & {
    sparse?: { indices: BufferViewReference; values: BufferViewReference };
  })[];
}

/** GLTFExporter appends encoded images in completion order. Pack them in image index order. */
export function orderGlbImages(binary: ArrayBuffer): BlobPart[] {
  const input = new DataView(binary);
  const jsonEnd = 20 + input.getUint32(12, true);
  const json: GlbJson = JSON.parse(new TextDecoder().decode(new Uint8Array(binary, 20, jsonEnd - 20)));
  const imageViews = new Set(json.images?.flatMap(image => image.bufferView === undefined ? [] : [image.bufferView]));
  const views = json.bufferViews;
  if (!views || !imageViews.size) return [binary];

  const ordered = [...views.keys()].filter(index => !imageViews.has(index)).concat([...imageViews]);
  const newIndices = new Map(ordered.map((index, newIndex) => [index, newIndex]));
  let offset = 0;
  const data = ordered.map(index => {
    const view = views[index];
    const bytes = new Uint8Array(binary, jsonEnd + 8 + (view.byteOffset ?? 0), view.byteLength);
    view.byteOffset = offset;
    offset += Math.ceil(view.byteLength / 4) * 4;
    return [bytes, new Uint8Array((4 - view.byteLength % 4) % 4)];
  }).flat();
  if (json.buffers?.[0]) json.buffers[0].byteLength = offset;
  json.bufferViews = ordered.map(index => views[index]);
  function remap(reference: BufferViewReference) {
    if (reference.bufferView !== undefined) reference.bufferView = newIndices.get(reference.bufferView)!;
  }
  for (const image of json.images ?? []) remap(image);
  for (const accessor of json.accessors ?? []) {
    remap(accessor);
    if (accessor.sparse) {
      remap(accessor.sparse.indices);
      remap(accessor.sparse.values);
    }
  }

  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const paddedJson = new Uint8Array(Math.ceil(encoded.length / 4) * 4).fill(0x20);
  paddedJson.set(encoded);
  const header = binary.slice(0, 20);
  const output = new DataView(header);
  output.setUint32(8, 28 + paddedJson.length + offset, true);
  output.setUint32(12, paddedJson.length, true);
  const binHeader = binary.slice(jsonEnd, jsonEnd + 8);
  new DataView(binHeader).setUint32(0, offset, true);
  return [header, paddedJson, binHeader, ...data];
}
