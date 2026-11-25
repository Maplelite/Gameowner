// Test helpers: a small GIF decoder used to check the encoder's output.
export function decodeGIF(bytes) {
  let p = 0;
  const u8 = () => bytes[p++];
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error('bad signature');
  p = 6;
  const width = u16(), height = u16(), packed = u8();
  u8(); u8();
  let gct = [];
  if (packed & 0x80) {
    const n = 1 << ((packed & 7) + 1);
    for (let i = 0; i < n; i++) gct.push([u8(), u8(), u8()]);
  }
  const frames = [];
  let gce = null, loop = null;
  for (;;) {
    const b = u8();
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8();
      const blocks = [];
      for (let n = u8(); n; n = u8()) { blocks.push(bytes.slice(p, p + n)); p += n; }
      if (label === 0xf9) {
        const d = blocks[0];
        gce = { transparent: d[0] & 1 ? d[3] : -1, delay: d[1] | (d[2] << 8), disposal: (d[0] >> 2) & 7 };
      } else if (label === 0xff && String.fromCharCode(...blocks[0]) === 'NETSCAPE2.0') {
        loop = blocks[1][1] | (blocks[1][2] << 8);
      }
    } else if (b === 0x2c) {
      const x = u16(), y = u16(), w = u16(), h = u16(), pk = u8();
      if (pk & 0x80) throw new Error('local tables not expected');
      const minCode = u8();
      const data = [];
      for (let n = u8(); n; n = u8()) { for (let i = 0; i < n; i++) data.push(bytes[p + i]); p += n; }
      frames.push({ x, y, w, h, indices: lzwDecode(data, minCode, w * h), ...gce });
      gce = null;
    } else throw new Error('unexpected block ' + b);
  }
  return { width, height, palette: gct, frames, loop };
}

function lzwDecode(data, minCode, count) {
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, dict, next;
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; dict[clear] = []; dict[eoi] = []; next = eoi + 1; size = minCode + 1; };
  reset();
  const out = [];
  let bit = 0, prev = null;
  const read = () => {
    let v = 0;
    for (let i = 0; i < size; i++, bit++) v |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
    return v;
  };
  while (bit + size <= data.length * 8) {
    const code = read();
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    let entry;
    if (code < next && dict[code]) entry = dict[code];
    else if (code === next && prev) entry = prev.concat(prev[0]);
    else throw new Error('bad code ' + code);
    out.push(...entry);
    if (prev) {
      if (next < 4096) dict[next++] = prev.concat(entry[0]);
      if (next === (1 << size) && size < 12) size++;
    }
    prev = entry;
  }
  if (out.length !== count) throw new Error(`decoded ${out.length} pixels, expected ${count}`);
  return out;
}
