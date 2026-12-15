const KTX2_ID = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/** Validate the bounded 2D Basis subset of KTX2 before handing it to the transcoder. */
export function inspectBasisTexture(bytes: Uint8Array, maxDimension: number) {
  const invalid = () => new Error('This GLB has an invalid 2D Basis Universal KTX2 texture.');
  if (bytes.length < 104 || !KTX2_ID.every((value, i) => bytes[i] === value)) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(20, true);
  const height = view.getUint32(24, true);
  const levels = view.getUint32(40, true);
  const scheme = view.getUint32(44, true);
  if (width > maxDimension || height > maxDimension) {
    throw new Error(`This GLB image is ${width}×${height}px (maximum texture dimension is ${maxDimension}×${maxDimension}px).`);
  }
  if (view.getUint32(12, true) !== 0 || view.getUint32(16, true) !== 1
    || !width || !height || width % 4 !== 0 || height % 4 !== 0
    || view.getUint32(28, true) !== 0 || view.getUint32(32, true) !== 0 || view.getUint32(36, true) !== 1
    || !levels || levels > 1 + Math.floor(Math.log2(Math.max(width, height))) || scheme > 2) {
    throw invalid();
  }

  const tableEnd = 80 + levels * 24;
  const ranges: Array<[number, number]> = [];
  const addRange = (offset: number, length: number, required: boolean) => {
    if (!length && !required && !offset) return;
    if (!length || offset < tableEnd || length > bytes.length - offset) throw invalid();
    ranges.push([offset, offset + length]);
  };
  const dfdOffset = view.getUint32(48, true);
  const dfdLength = view.getUint32(52, true);
  const sgdOffset = Number(view.getBigUint64(64, true));
  const sgdLength = Number(view.getBigUint64(72, true));
  addRange(dfdOffset, dfdLength, true);
  addRange(view.getUint32(56, true), view.getUint32(60, true), false);
  addRange(sgdOffset, sgdLength, scheme === 1);
  if ((dfdLength !== 44 && dfdLength !== 60)
    || view.getUint32(dfdOffset, true) !== dfdLength
    || view.getUint16(dfdOffset + 10, true) !== dfdLength - 4
    || view.getUint8(dfdOffset + 12) !== (scheme === 1 ? 163 : 166)
    || view.getUint32(dfdOffset + 16, true) !== 0x00000303
    || (scheme !== 1 && sgdLength !== 0)) {
    throw invalid();
  }
  if (scheme === 1) {
    const descriptorsEnd = 20 + levels * 20;
    if (sgdLength < descriptorsEnd || descriptorsEnd + view.getUint32(sgdOffset + 4, true)
      + view.getUint32(sgdOffset + 8, true) + view.getUint32(sgdOffset + 12, true)
      + view.getUint32(sgdOffset + 16, true) !== sgdLength) throw invalid();
  }
  let rgbaBytes = 0;
  let blockBytesTotal = 0;
  for (let level = 0; level < levels; level++) {
    const i = 80 + level * 24;
    if (i + 24 > bytes.length) throw invalid();
    const length = Number(view.getBigUint64(i + 8, true));
    const expanded = Number(view.getBigUint64(i + 16, true));
    const mipWidth = Math.max(1, width >> level);
    const mipHeight = Math.max(1, height >> level);
    const blockBytes = Math.ceil(mipWidth / 4) * Math.ceil(mipHeight / 4) * 16;
    rgbaBytes += mipWidth * mipHeight * 4;
    blockBytesTotal += blockBytes;
    if (expanded !== (scheme === 1 ? 0 : blockBytes) || (scheme === 0 && length !== blockBytes)) throw invalid();
    addRange(Number(view.getBigUint64(i, true)), length, true);
    if (scheme === 1) {
      const j = sgdOffset + 20 + level * 20;
      const rgbEnd = view.getUint32(j + 4, true) + view.getUint32(j + 8, true);
      const alphaEnd = view.getUint32(j + 12, true) + view.getUint32(j + 16, true);
      if (!view.getUint32(j + 8, true) || rgbEnd > length || alphaEnd > length) throw invalid();
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some(([start], i) => i > 0 && start < ranges[i - 1][1])) throw invalid();
  return { width, height, decodedBytes: Math.max(rgbaBytes, blockBytesTotal) };
}
