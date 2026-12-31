import { makeError } from './i18n.js';

/**
 * Minimal zero-dependency QR Code SVG generator (ISO/IEC 18004, Byte mode, ECC Level L, Versions 1..6).
 * Handles UTF-8 strings up to 134 bytes cleanly — ideal for invite URLs with room codes.
 */

// Version 1..6 Level L parameters: [totalCodewords, ecCodewordsPerBlock, numBlocks, alignmentPositions]
const VERSION_TABLE = [
  null,
  { size: 21, total: 26, ecPerBlock: 7, blocks: 1, align: [] },
  { size: 25, total: 44, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { size: 29, total: 70, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { size: 33, total: 100, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { size: 37, total: 134, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { size: 41, total: 172, ecPerBlock: 18, blocks: 2, align: [6, 34] }
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return Array.from(res);
}

function encodeDataBytes(text) {
  return Array.from(new TextEncoder().encode(text));
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 6; v++) {
    const info = VERSION_TABLE[v];
    const dataCodewords = info.total - info.ecPerBlock * info.blocks;
    // Byte mode overhead: 4 bits mode + 8 bits length = 12 bits; +4 terminator = 16 bits = 2 bytes
    if (byteLen + 2 <= dataCodewords) return v;
  }
  throw makeError('QR_TOO_LONG', 'URL слишком длинный для QR-кода');
}

function buildCodewords(bytes, version) {
  const info = VERSION_TABLE[version];
  const dataCapacity = info.total - info.ecPerBlock * info.blocks;
  const bits = [];

  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte = 0100
  pushBits(0b0100, 4);
  // Character count (8 bits for versions 1..9)
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const totalDataBits = dataCapacity * 8;
  const termLen = Math.min(4, totalDataBits - bits.length);
  pushBits(0, termLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }

  // Pad bytes 0xEC, 0x11
  let toggle = true;
  while (data.length < dataCapacity) {
    data.push(toggle ? 0xec : 0x11);
    toggle = !toggle;
  }

  // Split into blocks & interleave
  const blockLen = Math.floor(dataCapacity / info.blocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < info.blocks; b++) {
    const slice = data.slice(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, info.ecPerBlock));
  }

  const finalBytes = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < info.blocks; b++) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < info.ecPerBlock; i++) {
    for (let b = 0; b < info.blocks; b++) finalBytes.push(ecBlocks[b][i]);
  }

  return finalBytes;
}

function createMatrix(version) {
  const size = VERSION_TABLE[version].size;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = VERSION_TABLE[version].align;
  for (const r of align) {
    for (const c of align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFunc(size - 8, 8, true);

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }

  return { size, modules, isFunc };
}

function writeFormatInfo(matrix, maskId) {
  const { size, modules } = matrix;
  // Level L = 01
  const data = (0b01 << 3) | maskId;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const bit = (idx) => (bits >>> idx) & 1;

  // Around top-left finder
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = coords1[i];
    modules[r][c] = bit(14 - i);
  }

  // Split across bottom-left & top-right
  for (let i = 0; i < 7; i++) {
    modules[size - 1 - i][8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    modules[8][size - 8 + i] = bit(7 - i);
  }
}

export function generateQrMatrix(text) {
  const bytes = encodeDataBytes(text);
  const version = chooseVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const matrix = createMatrix(version);
  const { size, modules, isFunc } = matrix;

  // Place data bits in upward/downward zigzag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          // Apply mask 0: (r + c) % 2 === 0
          modules[r][c] = (r + c) % 2 === 0 ? dark ^ 1 : dark;
        }
      }
    }
    upward = !upward;
  }

  writeFormatInfo(matrix, 0);
  return modules;
}

export function renderQrSvg(text, quietZone = 4, { bg = '#fffafc', fg = '#3b1d2e', ariaLabel = 'QR code' } = {}) {
  const modules = generateQrMatrix(text);
  const n = modules.length;
  const dim = n + quietZone * 2;
  let path = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (modules[r][c]) {
        path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
      }
    }
  }
  const safeBg = /^#[0-9a-fA-F]{3,6}$/.test(bg) ? bg : '#fffafc';
  const safeFg = /^#[0-9a-fA-F]{3,6}$/.test(fg) ? fg : '#3b1d2e';
  const safeLabel = String(ariaLabel)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  return `<svg viewBox="0 0 ${dim} ${dim}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${safeLabel}"><rect width="${dim}" height="${dim}" fill="${safeBg}" rx="3"/><path d="${path}" fill="${safeFg}"/></svg>`;
}
