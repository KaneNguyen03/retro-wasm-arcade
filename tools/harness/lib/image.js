// A small PNG reader and the "is this blank?" measure, so the check needs no
// image library. Handles what Chromium writes for screenshots: 8-bit RGB or
// RGBA, not interlaced.
"use strict";
const zlib = require("zlib");

function decodePng(buf) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const colorType = data[9];
      if (data[8] !== 8 || (colorType !== 2 && colorType !== 6) || data[12] !== 0) {
        throw new Error(`unsupported PNG (depth ${data[8]}, colour type ${colorType}, interlace ${data[12]})`);
      }
      channels = colorType === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[dst + x - channels] : 0;
      const b = y > 0 ? out[dst - stride + x] : 0;
      const c = x >= channels && y > 0 ? out[dst - stride + x - channels] : 0;
      let predicted = 0;
      if (filter === 1) {
        predicted = a;
      } else if (filter === 2) {
        predicted = b;
      } else if (filter === 3) {
        predicted = (a + b) >> 1;
      } else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = (raw[src + x] + predicted) & 255;
    }
  }
  return { width, height, channels, data: out };
}

// Measures a rectangle of the image (in image pixels; the whole image when
// omitted):
//   colors  distinct colours after rounding each channel to 16 levels
//   edges   share of pixels that differ clearly from the pixel to the right
//           or below; a flat fill or a smooth gradient has none
function measure(image, rect) {
  const { width, height, channels, data } = image;
  const x0 = Math.max(0, Math.floor(rect ? rect.x : 0));
  const y0 = Math.max(0, Math.floor(rect ? rect.y : 0));
  const x1 = Math.min(width - 1, Math.ceil(rect ? rect.x + rect.w : width) - 1);
  const y1 = Math.min(height - 1, Math.ceil(rect ? rect.y + rect.h : height) - 1);
  const seen = new Set();
  let edges = 0;
  let count = 0;
  const diff = (i, j) => Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * channels;
      seen.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
      if (diff(i, i + channels) > 40 || diff(i, i + width * channels) > 40) {
        edges += 1;
      }
      count += 1;
    }
  }
  return { colors: seen.size, edges: count ? edges / count : 0 };
}

// What counts as "something is drawn there".
const MIN_COLORS = 12;
const MIN_EDGES = 0.004;

function isBlank(m) {
  return m.colors < MIN_COLORS || m.edges < MIN_EDGES;
}

module.exports = { decodePng, measure, isBlank, MIN_COLORS, MIN_EDGES };
