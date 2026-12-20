/**
 * Tiny Radiance .hdr (RGBE) loader → linear float RGBA.
 * Supports the common new-style RLE scanlines and flat/uncompressed files.
 * Large maps are box-downsampled to at most 2048 wide (reflections are blurry anyway).
 */
export interface HDRImage {
  data: Float32Array;
  width: number;
  height: number;
}

export function parseHDR(buffer: ArrayBuffer): HDRImage {
  const bytes = new Uint8Array(buffer);
  let pos = 0;
  const readLine = () => {
    let s = '';
    while (pos < bytes.length && bytes[pos] !== 0x0a) s += String.fromCharCode(bytes[pos++]);
    pos++;
    return s;
  };
  const magic = readLine();
  if (!magic.startsWith('#?')) throw new Error('Not a Radiance HDR file');
  let line = '';
  while ((line = readLine()) !== '') {
    if (line.startsWith('FORMAT=') && !line.includes('32-bit_rle_rgbe')) throw new Error('Unsupported HDR format: ' + line);
    if (pos >= bytes.length) throw new Error('Bad HDR header');
  }
  const res = readLine().trim().split(/\s+/);
  // Typical: "-Y height +X width"
  const height = parseInt(res[1], 10);
  const width = parseInt(res[3], 10);
  if (!width || !height) throw new Error('Bad HDR resolution line');

  const rgbe = new Uint8Array(width * height * 4);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    const isRLE =
      width >= 8 && width < 32768 && bytes[pos] === 2 && bytes[pos + 1] === 2 && ((bytes[pos + 2] << 8) | bytes[pos + 3]) === width;
    if (isRLE) {
      pos += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          let count = bytes[pos++];
          if (count > 128) {
            count -= 128;
            const v = bytes[pos++];
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = v;
          } else {
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = bytes[pos++];
          }
        }
      }
      rgbe.set(scan, y * width * 4);
    } else {
      rgbe.set(bytes.subarray(pos, pos + width * 4), y * width * 4);
      pos += width * 4;
    }
  }

  // Decode RGBE -> float, downsampling by an integer factor if huge.
  const f = Math.max(1, Math.ceil(width / 2048));
  const ow = Math.floor(width / f);
  const oh = Math.floor(height / f);
  const data = new Float32Array(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < f; dy++) {
        for (let dx = 0; dx < f; dx++) {
          const i = ((y * f + dy) * width + (x * f + dx)) * 4;
          const e = rgbe[i + 3];
          if (e) {
            const k = Math.pow(2, e - 136); // 2^(e-128) / 256
            r += rgbe[i] * k;
            g += rgbe[i + 1] * k;
            b += rgbe[i + 2] * k;
          }
        }
      }
      const o = (y * ow + x) * 4;
      const n = f * f;
      data[o] = r / n;
      data[o + 1] = g / n;
      data[o + 2] = b / n;
      data[o + 3] = 1;
    }
  }
  return { data, width: ow, height: oh };
}
