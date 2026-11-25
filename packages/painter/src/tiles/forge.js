// The LPC tile forge's generator, unchanged: seamless 32×32 ground tiles, variants,
// detail tiles and LPC-layout terrain sheets drawn from noise and simple shapes, with
// colours from the LPC style guide's palette. From the project owner's "LPC tile forge"
// page; see src/tiles/CREDITS.md. Only the wrapper (first and last lines) is new.
const G = {};
(function (G) {
  'use strict';

  // Palette sampled from the LPC style guide (colors.png), 132 colors.
  const PAL_HEX = '#2b1c1d #3e2613 #62351c #744b30 #996b4a #ae764b #b88751 #c39753 #d9b75c #322125 #896f42 #a17c50 #c2ad57 #613025 #8f5030 #9d6639 #aa8550 #482421 #5b3026 #723e2a #7d4d35 #865e40 #926c42 #1d131e #411e05 #4b2b13 #704325 #75502d #9a6f37 #43181c #51221e #803526 #8f4426 #130d14 #241213 #311210 #4a1f16 #000000 #080a0a #101414 #1c2222 #22282a #2a3034 #004337 #006b46 #2f8136 #499231 #64a42c #101820 #003023 #105b2d #397e00 #81a100 #0c2d2b #074337 #0b5c2f #302732 #3a313a #4b444c #5e5252 #7e7068 #867e7f #2e2533 #31313e #4a5057 #818b8b #3d3748 #4d4a5d #726b7e #b19998 #c4b59f #e5e6c7 #ffffff #79979d #a8c4b1 #d6e1d3 #46425d #586b90 #748da4 #8aaaab #a9c9ca #c8e8e8 #474ea5 #5a72dd #61a0ef #83c6ff #380510 #460d0d #691503 #7b2008 #973c23 #9d5427 #54242e #6c3536 #904237 #b14e45 #ba6c4c #8a3d28 #b16145 #301723 #43212a #5e2b2a #6c362f #b7996a #c0aa76 #c7b47a #cbba7b #cfc587 #573726 #684415 #986a20 #b78c41 #ccbd7b #2c2d16 #2e403a #315b49 #557e85 #27232a #523745 #ae424a #e43c3c #ff5442 #ff7b3a #ffa749 #156c99 #0098b2 #00cfdf #2f1c40 #543873 #695b95 #8188be #959fc5'.split(' ');
  const hx = (h) => { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; };
  // Pure black and pure white are excluded from snapping ("no pure colors").
  const PAL = PAL_HEX.filter((h) => h !== '#000000' && h !== '#ffffff').map(hx);
  const SHADOW = [0x32, 0x21, 0x25];
  const SHADOW_A = 153; // 60% opacity

  // ---------- random + noise ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  const seedOf = (...p) => hashStr(p.join('|'));
  // Periodic value noise: period 32 px, `cells` lattice points per period.
  function makeNoise(seed, cells, period) {
    period = period || 32;
    const r = mulberry32(seed); const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = r();
    const s = period / cells;
    return function (x, y) {
      const px = (((x % period) + period) % period) / s, py = (((y % period) + period) % period) / s;
      const x0 = Math.floor(px), y0 = Math.floor(py);
      let tx = px - x0, ty = py - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
      const a = g[y0 * cells + x0], b = g[y0 * cells + x1], c = g[y1 * cells + x0], d = g[y1 * cells + x1];
      return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
    };
  }

  // ---------- color ----------
  function rgb2hsv([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
    return [h, mx ? d / mx : 0, mx];
  }
  function hsv2rgb([h, s, v]) {
    h = ((h % 360) + 360) % 360;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function nearest(c) {
    let best = PAL[0], bd = Infinity;
    for (const p of PAL) {
      const rm = (c[0] + p[0]) / 2, dr = c[0] - p[0], dg = c[1] - p[1], db = c[2] - p[2];
      const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  // ---------- materials ----------
  const MATS = {
    grass: { name: 'Grass', kind: 'raised', jag: [2.4, 1.0],
      ramp: { K: '#004337', D: '#006b46', B: '#2f8136', M: '#499231', L: '#64a42c', H: '#81a100' },
      blotch: { hi: 'M', amt: 0.16 }, marks: 'blade', markBase: 4, details: ['flowers', 'tufts', 'rocks'], under: 'dirt' },
    dirt: { name: 'Dirt', kind: 'raised', jag: [1.3, 1.2],
      ramp: { K: '#744b30', D: '#996b4a', D2: '#ae764b', B: '#b88751', M: '#c39753', L: '#c2ad57', H: '#d9b75c' },
      blotch: { lo: 'D2', lo2: 'D', hi: 'M', amt: 1.0 }, marks: 'speck', markBase: 4, details: ['pebbles', 'roots', 'rocks'], under: 'grass' },
    sand: { name: 'Sand', kind: 'raised', jag: [0.8, 1.4],
      ramp: { K: '#aa8550', D: '#b7996a', D2: '#c0aa76', B: '#c7b47a', M: '#cbba7b', L: '#cfc587', H: '#e5e6c7' },
      blotch: { lo: 'D2', hi: 'M', amt: 0.45 }, marks: 'ripple', markBase: 3, details: ['shells', 'pebbles', 'starfish'], under: 'water' },
    snow: { name: 'Snow', kind: 'raised', jag: [1.0, 1.6],
      ramp: { K: '#748da4', D: '#8aaaab', D2: '#a9c9ca', B: '#c8e8e8', L: '#d6e1d3', H: '#e5e6c7' },
      blotch: { lo: 'D2', hi: 'L', amt: 0.3 }, marks: 'sparkle', markBase: 3, details: ['snowrock', 'footprints', 'sparkles'], under: 'dirt' },
    cave: { name: 'Cave floor', kind: 'raised', jag: [1.5, 1.2],
      ramp: { K: '#27232a', D: '#2e2533', D2: '#31313e', B: '#3d3748', M: '#4d4a5d', L: '#726b7e' },
      blotch: { lo: 'D2', hi: 'M', amt: 0.7 }, marks: 'speck', markBase: 3, details: ['rocks', 'mushrooms', 'cracks'], under: 'lava' },
    water: { name: 'Water', kind: 'sunken', jag: [1.0, 1.3], bank: 'dirt',
      ramp: { K: '#2f1c40', D: '#46425d', B: '#156c99', M: '#0098b2', L: '#00cfdf', H: '#83c6ff' },
      blotch: { hi: 'M', amt: 0.2 }, marks: 'wave', markBase: 3, details: ['lily', 'waterrock', 'ripples'], under: 'grass' },
    lava: { name: 'Lava', kind: 'sunken', jag: [1.3, 1.3], bank: 'cobble',
      ramp: { K: '#460d0d', D: '#691503', D2: '#973c23', B: '#e43c3c', M: '#ff5442', L: '#ff7b3a', H: '#ffa749' },
      blotch: { lo: 'D2', lo2: 'D', hi: 'L', amt: 0.7 }, marks: 'ember', markBase: 4, details: ['bubbles', 'crust', 'bubbles'], under: 'cave' },
    flagstone: { name: 'Stone floor', kind: 'flag',
      ramp: { K: '#3d3748', D: '#4d4a5d', B: '#726b7e', M: '#867e7f', L: '#b19998', H: '#c4b59f' },
      details: ['crack', 'moss', 'rubble'] },
    cobble: { name: 'Cobblestone', kind: 'cobble',
      ramp: { K: '#302732', D: '#3a313a', D2: '#4b444c', B: '#5e5252', M: '#7e7068', L: '#867e7f', H: '#b19998' },
      details: ['crack', 'moss', 'puddle'] },
    brick: { name: 'Brick wall', kind: 'brick',
      ramp: { K: '#43212a', D: '#5e2b2a', D2: '#6c362f', B: '#904237', M: '#b14e45', L: '#ba6c4c', X: '#5e5252', Y: '#4b444c' },
      details: ['crack', 'moss', 'hole'] },
    planks: { name: 'Wood floor', kind: 'planks',
      ramp: { K: '#3e2613', D: '#62351c', D2: '#744b30', B: '#8f5030', M: '#9d6639', L: '#ae764b', H: '#c39753' },
      details: ['knot', 'worn', 'nails'] },
    tilled: { name: 'Tilled soil', kind: 'tilled',
      ramp: { K: '#4a1f16', D: '#62351c', D2: '#744b30', B: '#865e40', M: '#996b4a', L: '#ae764b' },
      details: ['sprouts', 'seedlings', 'clods'] },
  };
  const ORDER = ['grass', 'dirt', 'sand', 'snow', 'water', 'lava', 'cave', 'flagstone', 'cobble', 'brick', 'planks', 'tilled'];
  const isTerrain = (k) => MATS[k].kind === 'raised' || MATS[k].kind === 'sunken';

  // Extra fixed colors for small decorations (all from the LPC palette).
  const EXTRA = {
    white: '#d6e1d3', cream: '#e5e6c7', yellow: '#d9b75c', gold: '#c39753', red: '#b14e45', blue: '#61a0ef',
    pink: '#ba6c4c', orange: '#ff7b3a', rust: '#973c23', teal: '#0098b2', cyan: '#00cfdf', bone: '#c4b59f',
  };

  // Build a material's ramp after indoor lighting, tint, and palette snapping.
  function rampFor(key, opts) {
    const src = MATS[key].ramp; const out = {};
    const base = rgb2hsv(hx(src.B));
    for (const k in src) {
      let c = hx(src[k]);
      if (opts.tint) { const h = rgb2hsv(c); h[0] += opts.tint; c = hsv2rgb(h); }
      if (opts.indoor) {
        const h = rgb2hsv(c);
        // cooler: nudge hue toward blue (220); less contrast: pull value toward the base value
        const target = 220; let dh = target - h[0]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
        h[0] += dh * 0.12; h[2] = h[2] + (base[2] - h[2]) * 0.25; h[1] *= 0.9;
        c = hsv2rgb(h);
      }
      if (opts.snap !== false) c = nearest(c);
      out[k] = c;
    }
    for (const k in EXTRA) out['x_' + k] = opts.snap !== false ? nearest(hx(EXTRA[k])) : hx(EXTRA[k]);
    return out;
  }

  // ---------- buffers ----------
  class Buf {
    constructor(w, h) { this.w = w; this.h = h; this.d = new Uint8ClampedArray(w * h * 4); }
    i(x, y) { return (y * this.w + x) * 4; }
    in(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
    set(x, y, c, a) { if (!this.in(x, y)) return; const i = this.i(x, y); this.d[i] = c[0]; this.d[i + 1] = c[1]; this.d[i + 2] = c[2]; this.d[i + 3] = a == null ? 255 : a; }
    a(x, y) { return this.in(x, y) ? this.d[this.i(x, y) + 3] : 0; }
    shadow(x, y) {
      if (!this.in(x, y)) return; const i = this.i(x, y); const al = this.d[i + 3];
      if (al === 0) { this.set(x, y, SHADOW, SHADOW_A); return; }
      if (al < 255) return; // already a shadow pixel
      for (let k = 0; k < 3; k++) this.d[i + k] = Math.round(this.d[i + k] * 0.4 + SHADOW[k] * 0.6);
    }
    clear(x, y) { if (this.in(x, y)) this.d.fill(0, this.i(x, y), this.i(x, y) + 4); }
    blit(src, dx, dy) {
      for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
        const si = src.i(x, y); if (!src.d[si + 3]) continue;
        const X = dx + x, Y = dy + y; if (!this.in(X, Y)) continue;
        const di = this.i(X, Y); const sa = src.d[si + 3] / 255;
        if (sa >= 1 || !this.d[di + 3]) { for (let k = 0; k < 4; k++) this.d[di + k] = src.d[si + k]; }
        else { for (let k = 0; k < 3; k++) this.d[di + k] = Math.round(src.d[si + k] * sa + this.d[di + k] * (1 - sa)); this.d[di + 3] = 255; }
      }
    }
  }

  // Stamps: rows of chars. Uppercase = ramp key, lowercase/digits mapped via cmap, 'S' = shadow, '.' = skip.
  function stamp(b, x0, y0, rows, cmap, flip) {
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const ch = flip ? row[row.length - 1 - x] : row[x];
        if (ch === '.') continue;
        if (ch === 'S') { b.shadow(x0 + x, y0 + y); continue; }
        const c = cmap[ch]; if (c) b.set(x0 + x, y0 + y, c);
      }
    }
  }
  const sw = (rows) => Math.max(...rows.map((r) => r.length));

  // Place stamps randomly without overlap, fully inside [m, 32-m].
  function scatter(b, rnd, count, pick, occ, margin, test) {
    margin = margin == null ? 1 : margin;
    let placed = 0;
    for (let tries = 0; tries < count * 25 && placed < count; tries++) {
      const { rows, cmap, flip } = pick();
      const w = sw(rows), h = rows.length;
      const ox = b._ox || 0, oy = b._oy || 0, cw = b._cw || b.w, ch = b._ch || b.h;
      const x = ox + margin + Math.floor(rnd() * Math.max(1, cw - w - 2 * margin + 1));
      const y = oy + margin + Math.floor(rnd() * Math.max(1, ch - h - 2 * margin + 1));
      if (x + w > ox + cw - margin + 1 || y + h > oy + ch - margin + 1) continue;
      let ok = true;
      for (let yy = -1; yy <= h && ok; yy++) for (let xx = -1; xx <= w && ok; xx++) {
        const X = x + xx, Y = y + yy; if (occ && occ.has(X + ',' + Y)) ok = false;
      }
      if (ok && test) ok = test(x, y, w, h, rows);
      if (!ok) continue;
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (occ) occ.add((x + xx) + ',' + (y + yy));
      stamp(b, x, y, rows, cmap, flip);
      placed++;
    }
    return placed;
  }

  // ---------- shapes ----------
  const SH = {
    blade: [['..L', '.LM', 'LM.'], ['.L.', 'LM.', 'M..'], ['L', 'M'], ['L.L', 'MLM']],
    tuft: [['..L.L..', '.LML.L.', '.MLMLM.', 'LMDMDML', '.SSSSS.'], ['.L..L', 'LMLLM', 'MDMDM', 'SSSSS'], ['L.L.L', 'MLMLM', 'DMDMD', '.SSS.']],
    flower: [['.p.', 'pcp', '.pS']],
    rock: [['.LLM.', 'LMMBD', 'MBBDK', '.DKK.', '..SSS'], ['LM.', 'MBD', '.DK', '.SS'], ['.LM.', 'LBBD', 'MBDK', '.SSS']],
    pebble: [['LD'], ['L', 'D'], ['LM', 'DK']],
    speck: [['L', 'm'], ['m'], ['l', 'm']],
    ripple: [['.LLL.', 'L...L'], ['LLL', '.mm'], ['.LL..', 'L..LL']],
    sparkle: [['H'], ['.L.', 'LHL', '.L.'], ['L']],
    wave: [['.MMM.', 'M...M'], ['.LL.', 'M..M'], ['MM.', '..L']],
    ember: [['H'], ['LH', '.L'], ['L']],
    shell: [['.w.', 'wcw', 'cwS'], ['ww', 'cS']],
    starfish: [['..o..', 'oooo.', '.ooo.', 'o.o..', '...S.']],
    snowrock: [['.wwv.', 'wvvMD', 'MBBDK', '.DKK.', '..SSS'], ['wv.', 'MBD', '.DK', '.SS']],
    foot: [['dd', 'dd', '.d'], ['dd', 'dd']],
    lily: [['.MMMM.', 'MBBM.M', 'MBBBBM', '.DDDD.', '..SS..'], ['.MMM.', 'MBB.M', 'MBBBM', '.DDD.']],
    lilyflower: [['.p.', 'pcp']],
    ring: [['.LLL.', 'L...L', '.LLL.'], ['.LL.', 'L..L', '.LL.']],
    bubble: [['.DD.', 'DLHD', 'DLLD', '.DD.'], ['.D.', 'DHD', '.D.']],
    mushroom: [['.ab.', 'abba', '.ss.', '.SS.'], ['ab', 'ss', 'SS']],
    sprout: [['L.L', '.M.', '.D.'], ['.L.', 'LML', '.D.']],
    seedling: [['L', 'M'], ['LL', '.M']],
    clod: [['LM', 'MD'], ['.L.', 'LMD', '.DK']],
  };

  function cm(R, extra) { const o = Object.assign({}, R); return Object.assign(o, extra || {}); }

  // ---------- organic (terrain) painting ----------
  function paintOrganic(b, ox, oy, key, R, seed, amount, which) {
    const mat = MATS[key], bl = mat.blotch;
    const n1 = makeNoise(seed ^ 0x9e3779b9, 4), n2 = makeNoise(seed ^ 0x85ebca6b, 8), n3 = makeNoise(seed ^ 0xc2b2ae35, 16);
    const a = bl.amt * (which === 'center' ? 0.55 : 1) * (0.35 + amount * 1.1);
    const hiT = 0.80 - 0.26 * a, loT = 0.20 + 0.26 * a, lo2T = 0.12 + 0.14 * a;
    const lv = new Int8Array(1024);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      let v = 0.55 * n1(x, y) + 0.3 * n2(x, y) + 0.15 * n3(x, y);
      const e = Math.min(x, y, 31 - x, 31 - y); const win = Math.min(1, e / 3);
      v = 0.5 + (v - 0.5) * win;
      let l = 0;
      if (bl.hi && v > hiT) l = 1;
      else if (bl.lo2 && v < lo2T) l = -2;
      else if (bl.lo && v < loT) l = -1;
      lv[y * 32 + x] = l;
    }
    // remove lonely pixels (toon-style blocks, no noise)
    for (let pass = 0; pass < 2; pass++) for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const v = lv[y * 32 + x];
      const nb = [lv[y * 32 + ((x + 1) & 31)], lv[y * 32 + ((x + 31) & 31)], lv[((y + 1) & 31) * 32 + x], lv[((y + 31) & 31) * 32 + x]];
      if (nb.filter((q) => q === v).length === 0) {
        const cnt = {}; nb.forEach((q) => { cnt[q] = (cnt[q] || 0) + 1; });
        lv[y * 32 + x] = +Object.keys(cnt).sort((p, q) => cnt[q] - cnt[p])[0];
      }
    }
    const map = { '0': R.B, '1': R[bl.hi], '-1': R[bl.lo], '-2': R[bl.lo2] };
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) b.set(ox + x, oy + y, map[lv[y * 32 + x]] || R.B);
  }

  function organicMarks(b, ox, oy, key, R, rnd, amount, which, idx, occ) {
    const mat = MATS[key];
    b._ox = ox; b._oy = oy; b._cw = 32; b._ch = 32;
    const n = Math.round(mat.markBase * (which === 'center' ? 0.6 : 1.2) * (0.3 + amount * 1.4));
    const base = cm(R, { m: R.D2 || R.D, l: R.M || R.L });
    const pick = {
      blade: () => ({ rows: SH.blade[Math.floor(rnd() * SH.blade.length)], cmap: base, flip: rnd() < 0.5 }),
      speck: () => ({ rows: SH.speck[Math.floor(rnd() * SH.speck.length)], cmap: cm(R, { m: R.D2 || R.D, l: R.L }), flip: false }),
      ripple: () => ({ rows: SH.ripple[Math.floor(rnd() * SH.ripple.length)], cmap: cm(R, { m: R.D2 }), flip: rnd() < 0.5 }),
      sparkle: () => ({ rows: SH.sparkle[Math.floor(rnd() * (amount > 0.5 ? 3 : 1))], cmap: R, flip: false }),
      wave: () => ({ rows: SH.wave[Math.floor(rnd() * SH.wave.length)], cmap: R, flip: rnd() < 0.5 }),
      ember: () => ({ rows: SH.ember[Math.floor(rnd() * SH.ember.length)], cmap: R, flip: rnd() < 0.5 }),
    }[mat.marks];
    if (which === 'detail') detailOrganic(b, key, R, rnd, amount, idx, occ);
    scatter(b, rnd, n, pick, occ, 2);
    delete b._ox; delete b._oy; delete b._cw; delete b._ch;
  }

  function detailOrganic(b, key, R, rnd, amount, idx, occ) {
    const mat = MATS[key]; const theme = mat.details[idx % mat.details.length];
    const stone = rampFor('flagstone', b._opts || {});
    const grass = rampFor('grass', b._opts || {});
    const water = rampFor('water', b._opts || {});
    const k = 1 + Math.round(amount * 2);
    const one = (set, cmap) => () => ({ rows: set[Math.floor(rnd() * set.length)], cmap, flip: rnd() < 0.5 });
    switch (theme) {
      case 'flowers': {
        const kinds = [['x_white', 'x_yellow'], ['x_yellow', 'x_gold'], ['x_red', 'x_yellow'], ['x_blue', 'x_cream']];
        const kk = kinds[Math.floor(rnd() * kinds.length)];
        scatter(b, rnd, 3 + k * 2, () => ({ rows: SH.flower[0], cmap: { p: R[kk[0]], c: R[kk[1]] }, flip: false }), occ, 2);
        break;
      }
      case 'tufts': scatter(b, rnd, 1 + k, one(SH.tuft, R), occ, 1); break;
      case 'rocks': scatter(b, rnd, 1 + k, one(SH.rock, stone), occ, 2); break;
      case 'pebbles': scatter(b, rnd, 4 + k * 2, one(SH.pebble, stone), occ, 2); break;
      case 'roots': {
        for (let r = 0; r < 1 + k; r++) {
          let x = b._ox + 4 + Math.floor(rnd() * 24), y = b._oy + 4 + Math.floor(rnd() * 24); let dx = rnd() < 0.5 ? 1 : -1;
          for (let s = 0; s < 6 + Math.floor(rnd() * 5); s++) {
            if (x < b._ox + 2 || x > b._ox + 29 || y < b._oy + 2 || y > b._oy + 29) break;
            b.set(x, y, R.K); b.set(x, y - 1, R.D);
            if (rnd() < 0.35) y += rnd() < 0.5 ? 1 : -1; x += dx;
          }
        }
        break;
      }
      case 'shells': scatter(b, rnd, 2 + k, one(SH.shell, { w: R.x_cream, c: R.x_pink }), occ, 2); break;
      case 'starfish': scatter(b, rnd, 1, one(SH.starfish, { o: R.x_orange }), occ, 3); scatter(b, rnd, 2, one(SH.shell, { w: R.x_cream, c: R.x_pink }), occ, 2); break;
      case 'snowrock': scatter(b, rnd, 1 + k, one(SH.snowrock, cm(stone, { w: R.H, v: R.L })), occ, 2); break;
      case 'footprints': {
        let x = b._ox + 6 + Math.floor(rnd() * 4), y = b._oy + 3;
        for (let s = 0; s < 4; s++) { stamp(b, x + (s % 2) * 5, y + s * 7, SH.foot[0], { d: R.D2 }); }
        break;
      }
      case 'sparkles': scatter(b, rnd, 3 + k * 2, one([SH.sparkle[1]], R), occ, 2); break;
      case 'mushrooms': scatter(b, rnd, 2 + k, one(SH.mushroom, { a: R.x_teal, b: R.x_cyan, s: R.x_bone }), occ, 2); break;
      case 'cracks': crackLines(b, R, rnd, 1 + k, b._ox, b._oy, 32, 32); break;
      case 'lily': {
        scatter(b, rnd, 1 + Math.round(k / 2), one(SH.lily, grass), occ, 2);
        scatter(b, rnd, 1, () => ({ rows: SH.lilyflower[0], cmap: { p: R.x_red, c: R.x_yellow }, flip: false }), null, 4, (x, y) => true);
        break;
      }
      case 'waterrock': scatter(b, rnd, 1 + Math.round(k / 2), () => ({ rows: SH.rock[0].slice(0, 4).concat(['LLLLL']), cmap: cm(stone, { L: stone.L }), flip: rnd() < 0.5 }), occ, 3); break;
      case 'ripples': scatter(b, rnd, 1 + k, one(SH.ring, R), occ, 2); break;
      case 'bubbles': scatter(b, rnd, 2 + k, one(SH.bubble, R), occ, 2); break;
      case 'crust': crackLines(b, cm(R, { K: R.H, D: R.L }), rnd, 2 + k, b._ox, b._oy, 32, 32); break;
    }
  }

  function crackLines(b, R, rnd, count, ox, oy, w, h) {
    for (let c = 0; c < count; c++) {
      let x = ox + 4 + Math.floor(rnd() * (w - 8)), y = oy + 4 + Math.floor(rnd() * (h - 8));
      const len = 4 + Math.floor(rnd() * 6); let dir = Math.floor(rnd() * 4);
      for (let s = 0; s < len; s++) {
        if (x < ox + 2 || x > ox + w - 3 || y < oy + 2 || y > oy + h - 3) break;
        b.set(x, y, R.K);
        if (rnd() < 0.5) b.set(x + 1, y + 1, R.D);
        const d = [[1, 0], [0, 1], [1, 1], [-1, 1]][dir]; x += d[0]; y += d[1];
        if (rnd() < 0.4) dir = Math.floor(rnd() * 4);
      }
    }
  }

  // ---------- structured materials ----------
  function slabShade(b, x0, y0, w, h, R, tone, rnd, amount) {
    // mortar on top row and left column of each slab
    for (let x = 0; x < w; x++) b.set(x0 + x, y0, R.K);
    for (let y = 0; y < h; y++) b.set(x0, y0 + y, R.K);
    for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
      let c = tone;
      if (y === 1) c = R.L; else if (x === 1) c = R.M; else if (y === h - 1) c = R.D; else if (x === w - 1) c = R.D;
      b.set(x0 + x, y0 + y, c);
    }
    if (y0 + 1 < b.h) b.set(x0 + 1, y0 + 1, R.H || R.L);
    const sp = Math.round((w * h) / 90 * amount);
    for (let i = 0; i < sp; i++) {
      const x = x0 + 3 + Math.floor(rnd() * Math.max(1, w - 5)), y = y0 + 3 + Math.floor(rnd() * Math.max(1, h - 5));
      b.set(x, y, R.D); if (rnd() < 0.6) b.set(x, y - 1, tone === R.M ? R.L : R.M);
    }
  }

  function paintFlag(b, R, rnd, amount, which, idx, key) {
    const layouts = [
      [[0, 0, 16, 16], [16, 0, 16, 16], [0, 16, 16, 16], [16, 16, 16, 16]],
      [[0, 0, 32, 16], [0, 16, 16, 16], [16, 16, 16, 16]],
      [[0, 0, 16, 32], [16, 0, 16, 16], [16, 16, 16, 16]],
      [[0, 0, 20, 12], [20, 0, 12, 12], [0, 12, 12, 20], [12, 12, 20, 20]],
      [[0, 0, 12, 20], [12, 0, 20, 12], [12, 12, 20, 20], [0, 20, 12, 12]],
    ];
    const L = which === 'center' ? layouts[0] : layouts[Math.floor(rnd() * layouts.length)];
    for (const s of L) slabShade(b, s[0], s[1], s[2], s[3], R, rnd() < 0.25 ? R.M : R.B, rnd, amount);
    if (which === 'detail') {
      const theme = MATS[key].details[idx % MATS[key].details.length];
      if (theme === 'crack') crackLines(b, R, rnd, 2, 0, 0, 32, 32);
      if (theme === 'moss') moss(b, R, rnd, 2 + Math.round(amount * 2));
      if (theme === 'rubble') { b._ox = 0; b._oy = 0; scatter(b, rnd, 3, () => ({ rows: SH.rock[1 + Math.floor(rnd() * 2)], cmap: R, flip: rnd() < 0.5 }), new Set(), 3); delete b._ox; delete b._oy; }
      if (theme === 'puddle') puddle(b, rnd);
    }
  }

  function moss(b, R, rnd, n) {
    const g = rampFor('grass', b._opts || {});
    for (let i = 0; i < n; i++) {
      const cx = 3 + Math.floor(rnd() * 26), cy = 3 + Math.floor(rnd() * 26), r = 2 + rnd() * 2.5;
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
        const X = cx + x, Y = cy + y; if (X < 1 || Y < 1 || X > 30 || Y > 30) continue;
        if (x * x + y * y > r * r) continue;
        const i4 = b.i(X, Y); const c = [b.d[i4], b.d[i4 + 1], b.d[i4 + 2]];
        const isMortar = c[0] === R.K[0] && c[1] === R.K[1] && c[2] === R.K[2];
        const isDark = R.X && c[0] === R.X[0] && c[1] === R.X[1] && c[2] === R.X[2];
        if (isMortar || isDark || x * x + y * y < 2.2) b.set(X, Y, y < 0 ? g.M : (rnd() < 0.5 ? g.B : g.D));
      }
    }
  }

  function puddle(b, rnd) {
    const w = rampFor('water', b._opts || {});
    const cx = 9 + Math.floor(rnd() * 14), cy = 9 + Math.floor(rnd() * 14), rx = 5 + rnd() * 3, ry = 3 + rnd() * 1.5;
    for (let y = -6; y <= 6; y++) for (let x = -9; x <= 9; x++) {
      const v = (x * x) / (rx * rx) + (y * y) / (ry * ry);
      if (v > 1) continue;
      b.set(cx + x, cy + y, y < -ry + 1.5 ? w.D : (v < 0.35 && x < 0 ? w.M : w.B));
    }
    b.set(cx - 2, cy, w.L); b.set(cx - 1, cy, w.L);
  }

  function paintCobble(b, R, rnd, amount, which, idx, key, matSeed) {
    // fixed stone layout per material seed so every variant tiles with every other
    const sr = mulberry32(matSeed ^ 0xabc);
    const sites = [];
    for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 3; gx++) sites.push([gx * 10.67 + 2 + sr() * 6.5, gy * 10.67 + 2 + sr() * 6.5]);
    const tones = sites.map(() => { const q = rnd(); return q < 0.2 ? R.M : q < 0.35 ? R.D2 : R.B; });
    const wd = (a, c) => { let d = Math.abs(a - c); return Math.min(d, 32 - d); };
    const sd = (a, c) => { let d = a - c; if (d > 16) d -= 32; if (d < -16) d += 32; return d; };
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      let d1 = 1e9, d2 = 1e9, i1 = 0;
      sites.forEach((s, i) => { const dx = wd(x + 0.5, s[0]), dy = wd(y + 0.5, s[1]); const d = Math.sqrt(dx * dx + dy * dy); if (d < d1) { d2 = d1; d1 = d; i1 = i; } else if (d < d2) d2 = d; });
      const edge = d2 - d1;
      if (edge < 1.7) { b.set(x, y, R.K); continue; }
      const vx = sd(x + 0.5, sites[i1][0]), vy = sd(y + 0.5, sites[i1][1]);
      let c = tones[i1];
      if (edge < 3.6 && vy < -Math.abs(vx) * 0.4) c = c === R.M ? R.H : R.L;
      else if (edge < 3.6 && vy > Math.abs(vx) * 0.3) c = R.D;
      else if (edge < 2.8 && vx > 0) c = R.D2;
      b.set(x, y, c);
    }
    if (which === 'detail') {
      const theme = MATS[key].details[idx % MATS[key].details.length];
      if (theme === 'crack') crackLines(b, R, rnd, 2, 0, 0, 32, 32);
      if (theme === 'moss') moss(b, R, rnd, 3 + Math.round(amount * 2));
      if (theme === 'puddle') puddle(b, rnd);
    }
  }

  function paintBrick(b, R, rnd, amount, which, idx, key) {
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 8 : 0;
      for (let k = 0; k < 2; k++) {
        const bx = (off + k * 16) % 32, by = row * 8;
        const q = rnd(); const tone = which === 'center' ? (q < 0.15 ? R.M : R.B) : (q < 0.2 ? R.M : q < 0.35 ? R.D2 : R.B);
        for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) {
          const X = (bx + x) % 32, Y = by + y;
          let c;
          if (y === 0) c = R.X; else if (x === 0) c = R.X;
          else if (y === 1) c = R.L; else if (y === 7) c = R.D; else if (x === 15) c = R.D2; else c = tone;
          if (y === 1 && x === 0) c = R.Y;
          b.set(X, Y, c);
        }
        const sp = Math.round(amount * 2 * rnd());
        for (let s = 0; s < sp; s++) { const X = (bx + 3 + Math.floor(rnd() * 10)) % 32, Y = by + 3 + Math.floor(rnd() * 3); b.set(X, Y, R.D2); }
      }
    }
    if (which === 'detail') {
      const theme = MATS[key].details[idx % MATS[key].details.length];
      if (theme === 'crack') crackLines(b, cm(R, { K: R.K, D: R.D }), rnd, 2, 0, 0, 32, 32);
      if (theme === 'moss') moss(b, R, rnd, 2 + Math.round(amount * 2));
      if (theme === 'hole') {
        const row = 1 + Math.floor(rnd() * 2), off = row % 2 ? 8 : 0, bx = off + (rnd() < 0.5 ? 0 : 16) % 32, by = row * 8;
        for (let y = 1; y < 8; y++) for (let x = 1; x < 16; x++) { const X = (bx + x) % 32; b.set(X, by + y, y < 3 ? R.D : R.K); }
        b.set((bx + 2) % 32, by + 7, R.D2);
      }
    }
  }

  function paintPlanks(b, R, rnd, amount, which, idx, key) {
    for (let row = 0; row < 4; row++) {
      const by = row * 8; const tone = rnd() < 0.3 ? R.M : R.B;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 32; x++) {
        let c = tone; if (y === 0) c = R.K; else if (y === 1) c = R.L; else if (y === 7) c = R.D2;
        b.set(x, by + y, c);
      }
      // end seam somewhere inside the tile
      if (which !== 'center' || row % 2) {
        const sx = 6 + Math.floor(rnd() * 20);
        for (let y = 1; y < 8; y++) b.set(sx, by + y, R.K);
        for (let y = 2; y < 7; y++) b.set(sx + 1, by + y, R.L);
        b.set(sx - 2, by + 3, R.K); b.set(sx + 3, by + 3, R.K);
        b.set(sx - 2, by + 5, R.K); b.set(sx + 3, by + 5, R.K);
      }
      const g = Math.round(1 + amount * 3);
      for (let s = 0; s < g; s++) {
        const len = 3 + Math.floor(rnd() * 8), gx = 2 + Math.floor(rnd() * (28 - len)), gy = by + 3 + Math.floor(rnd() * 3);
        for (let x = 0; x < len; x++) b.set(gx + x, gy, R.D2);
      }
    }
    if (which === 'detail') {
      const theme = MATS[key].details[idx % MATS[key].details.length];
      const by = 8 * (1 + Math.floor(rnd() * 2)), bx = 6 + Math.floor(rnd() * 18);
      if (theme === 'knot') stamp(b, bx, by + 2, ['.dd.', 'dKKd', '.dd.'], { d: R.D, K: R.K });
      if (theme === 'worn') for (let y = 2; y < 6; y++) for (let x = 0; x < 9; x++) if ((x + y) % 7) b.set(bx + x, by + y, R.L);
      if (theme === 'nails') for (let r = 0; r < 4; r++) { b.set(4, r * 8 + 3, R.K); b.set(4, r * 8 + 2, R.H || R.L); b.set(27, r * 8 + 5, R.K); b.set(27, r * 8 + 4, R.H || R.L); }
    }
  }

  function paintTilled(b, R, rnd, amount, which, idx, key) {
    for (let y = 0; y < 32; y++) {
      const p = y % 8; let c;
      if (p === 0) c = R.L; else if (p < 4) c = R.M; else if (p === 4) c = R.B; else if (p < 7) c = R.D2; else c = R.D;
      for (let x = 0; x < 32; x++) b.set(x, y, c);
    }
    const cl = Math.round(2 + amount * 6);
    for (let s = 0; s < cl; s++) { const x = 2 + Math.floor(rnd() * 27), y = Math.floor(rnd() * 4) * 8 + 1 + Math.floor(rnd() * 2); stamp(b, x, y, SH.clod[0], R); }
    if (which === 'detail') {
      const theme = MATS[key].details[idx % MATS[key].details.length];
      const g = rampFor('grass', b._opts || {});
      if (theme === 'sprouts') for (let r = 0; r < 4; r++) for (let x = 3; x < 29; x += 8) stamp(b, x + (r % 2) * 4, r * 8, SH.sprout[(r + x) % 2], g);
      if (theme === 'seedlings') for (let r = 0; r < 4; r++) for (let x = 2; x < 30; x += 5) if (rnd() < 0.8) stamp(b, x, r * 8 + 1, SH.seedling[Math.floor(rnd() * 2)], g);
      if (theme === 'clods') for (let s = 0; s < 8; s++) { const x = 2 + Math.floor(rnd() * 26), y = Math.floor(rnd() * 4) * 8 + 1; stamp(b, x, y, SH.clod[1], R); }
    }
  }

  // ---------- public: one tile ----------
  function genTile(key, which, idx, opts) {
    const b = new Buf(32, 32); b._opts = opts;
    const seed = seedOf(opts.seed, key, which, idx);
    const matSeed = seedOf(opts.seed, key);
    const rnd = mulberry32(seed); const R = rampFor(key, opts);
    const amount = Math.max(0, Math.min(1, opts.amount == null ? 0.35 : opts.amount));
    const kind = MATS[key].kind;
    if (kind === 'raised' || kind === 'sunken') {
      paintOrganic(b, 0, 0, key, R, seed, amount, which);
      organicMarks(b, 0, 0, key, R, rnd, amount, which, idx, new Set());
    } else if (kind === 'flag') paintFlag(b, R, rnd, amount, which, idx, key);
    else if (kind === 'cobble') paintCobble(b, R, rnd, amount, which, idx, key, matSeed);
    else if (kind === 'brick') paintBrick(b, R, rnd, amount, which, idx, key);
    else if (kind === 'planks') paintPlanks(b, R, rnd, amount, which, idx, key);
    else if (kind === 'tilled') paintTilled(b, R, rnd, amount, which, idx, key);
    return b;
  }

  function tileSet(key, opts) {
    const out = [{ label: 'Base', which: 'center', buf: genTile(key, 'center', 0, opts) }];
    for (let i = 0; i < (opts.variants || 0); i++) out.push({ label: 'Variant ' + (i + 1), which: 'variant', buf: genTile(key, 'variant', i, opts) });
    for (let i = 0; i < (opts.details || 0); i++) out.push({ label: cap(MATS[key].details[i % MATS[key].details.length]), which: 'detail', buf: genTile(key, 'detail', i, opts) });
    return out;
  }
  const cap = (s) => ({ snowrock: 'Snowy rocks', waterrock: 'Rocks', lily: 'Lily pads', footprints: 'Footprints' })[s] || (s[0].toUpperCase() + s.slice(1));

  // ---------- public: LPC terrain sheet (96x192) ----------
  // Layout matches the LPC base terrain PNGs: col 0 rows 0-1 small patches, cols 1-2 rows 0-1 inner corners,
  // rows 2-4 a 3x3 outer block (corners + edges + center), row 5 three fill variants.
  function shapeSdf(cx, cy, x, y) {
    if (cy === 5) return -99;
    if (cy >= 2) { // rounded rect x 12..84, y 76..148, r 14
      const px = Math.abs(x - 48) - 36 + 14, py = Math.abs(y - 112) - 36 + 14;
      return Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - 14;
    }
    if (cx >= 1) return 12 - Math.hypot(x - 64, y - 32); // hole in the middle of the 2x2
    if (cy === 0) return Math.hypot(x - 16, y - 16) - 11;
    return Math.hypot(x - 16, y - 48) - 7;
  }

  function terrainSheet(key, opts) {
    const mat = MATS[key]; const W = 96, H = 192;
    const b = new Buf(W, H); b._opts = opts;
    const R = rampFor(key, opts); const amount = opts.amount == null ? 0.35 : opts.amount;
    for (let cy = 0; cy < 6; cy++) for (let cx = 0; cx < 3; cx++) {
      const which = cy === 5 ? 'variant' : 'center';
      const idx = cy === 5 ? cx % Math.max(1, opts.variants || 1) : 0;
      const t = genTile(key, which, idx, opts); b.blit(t, cx * 32, cy * 32);
    }
    const ss = seedOf(opts.seed, key, 'edge');
    const jh = makeNoise(ss ^ 0x51, 16), jl = makeNoise(ss ^ 0x77, 4);
    const [ah, al] = mat.jag;
    const E = (cx, cy, x, y) => shapeSdf(cx, cy, x, y) + ah * (jh(x, y) - 0.5) * 2 + al * (jl(x, y) - 0.5) * 2;
    const ins = (cx, cy, x, y) => E(cx, cy, x, y) < 0;
    const rnd = mulberry32(ss);
    const src = new Uint8ClampedArray(b.d);
    const out = new Buf(W, H); out._opts = opts;

    if (mat.kind === 'raised') {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
        if (!ins(cx, cy, x, y)) continue;
        const i = (y * W + x) * 4; out.d.set(src.subarray(i, i + 4), i);
      }
      // edge marks: denser detail near the edge (LPC: "more details on the edges")
      for (let cy = 0; cy < 5; cy++) for (let cx = 0; cx < 3; cx++) {
        out._ox = cx * 32; out._oy = cy * 32; out._cw = 32; out._ch = 32;
        const occ = new Set();
        const marks = { blade: SH.blade, speck: SH.speck, ripple: SH.ripple, sparkle: SH.sparkle }[mat.marks] || SH.speck;
        const cmap = cm(R, { m: R.D2 || R.D, l: R.M || R.L });
        scatter(out, rnd, Math.round(4 + amount * 10), () => ({ rows: marks[Math.floor(rnd() * Math.min(2, marks.length))], cmap, flip: rnd() < 0.5 }), occ, 1,
          (x, y, w, h) => {
            for (let yy = -1; yy <= h; yy++) for (let xx = -1; xx <= w; xx++) if (!ins(cx, cy, x + xx, y + yy)) return false;
            const e = E(cx, cy, x + w / 2, y + h / 2); return e > -8;
          });
      }
      delete out._ox; delete out._oy; delete out._cw; delete out._ch;
      // outline: darker shade of the material, never black; heavier on the south (shadow) side
      const snapshot = new Uint8ClampedArray(out.d);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
        if (!ins(cx, cy, x, y)) continue;
        const s = !ins(cx, cy, x, y + 1), n = !ins(cx, cy, x, y - 1), e = !ins(cx, cy, x + 1, y), w = !ins(cx, cy, x - 1, y);
        if (s) { out.set(x, y, R.K); if (ins(cx, cy, x, y - 1) && Math.floor((y - 1) / 32) === cy) out.set(x, y - 1, R.D); }
        else if (n || e || w) out.set(x, y, (e && rnd() < 0.5) ? R.K : R.D);
      }
      // drop shadow #322125 @ 60%: south side, a little to the east (light from above, slightly left)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
        if (ins(cx, cy, x, y)) continue;
        if (Math.floor((y - 1) / 32) === cy && ins(cx, cy, x, y - 1)) out.shadow(x, y);
        else if (Math.floor((x - 1) / 32) === cx && ins(cx, cy, x - 1, y) && rnd() < 0.5) out.shadow(x, y);
      }
      void snapshot;
    } else { // sunken: liquid inside, earth bank around it
      const BK = rampFor(mat.bank, opts);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const cx = Math.floor(x / 32), cy = Math.floor(y / 32);
        const i = (y * W + x) * 4;
        if (ins(cx, cy, x, y)) {
          out.d.set(src.subarray(i, i + 4), i);
          // shade the liquid just under the north bank
          if (!ins(cx, cy, x, y - 1)) out.set(x, y, R.D);
          else if (!ins(cx, cy, x, y - 2) && rnd() < 0.6) out.set(x, y, R.D);
          continue;
        }
        // north bank: the wall face we can see, 4 px tall, lit from the top
        let k = 0; for (let q = 1; q <= 4; q++) if (ins(cx, cy, x, y + q)) { k = q; break; }
        if (k) { out.set(x, y, [null, BK.K, BK.D, BK.B, BK.L][k] || BK.B); continue; }
        let near = false, south = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (ins(cx, cy, x + dx, y + dy)) { near = true; if (dy === -1) south = true; }
        if (near) out.set(x, y, south ? BK.L : BK.D);
      }
      // a few highlights on the liquid
      for (let cy = 0; cy < 5; cy++) for (let cx = 0; cx < 3; cx++) {
        out._ox = cx * 32; out._oy = cy * 32; out._cw = 32; out._ch = 32;
        const marks = mat.marks === 'wave' ? SH.wave : SH.ember;
        scatter(out, rnd, Math.round(2 + amount * 5), () => ({ rows: marks[Math.floor(rnd() * marks.length)], cmap: R, flip: rnd() < 0.5 }), new Set(), 1,
          (x, y, w, h) => { for (let yy = -2; yy <= h + 1; yy++) for (let xx = -1; xx <= w; xx++) if (!ins(cx, cy, x + xx, y + yy)) return false; return true; });
      }
      delete out._ox; delete out._oy; delete out._cw; delete out._ch;
    }
    return out;
  }

  // ---------- public: demo map layout using the terrain sheet ----------
  // Returns a list of draw ops: {sx, sy} cells of the terrain sheet to draw at map (mx, my).
  function demoLayout(seed) {
    const r = mulberry32(seed ^ 0x1234); const ops = [];
    for (let my = 1; my <= 5; my++) for (let mx = 1; mx <= 6; mx++) {
      let c;
      if (my === 1) c = mx === 1 ? [0, 2] : mx === 6 ? [2, 2] : [1, 2];
      else if (my === 5) c = mx === 1 ? [0, 4] : mx === 6 ? [2, 4] : [1, 4];
      else if (mx === 1) c = [0, 3]; else if (mx === 6) c = [2, 3];
      else if (mx >= 3 && mx <= 4 && my >= 2 && my <= 3) c = [mx - 2, my - 2];
      else c = r() < 0.6 ? [1, 3] : [Math.floor(r() * 3), 5];
      ops.push({ mx, my, sx: c[0], sy: c[1] });
    }
    ops.push({ mx: 7, my: 6, sx: 0, sy: 0 }); ops.push({ mx: 0, my: 0, sx: 0, sy: 1 });
    return ops;
  }

  G.LPCTiles = { MATS, ORDER, isTerrain, genTile, tileSet, terrainSheet, demoLayout, seedOf, mulberry32, Buf, rampFor, PAL_HEX };
})(G);

export const LPCTiles = G.LPCTiles;
