"use strict";
const fs = require("fs");
const path = require("path");

const SIDE = 480;
const LIMIT = 40000;
const HUB = [
  { id: "hook_miner", from: "desktop--hook_miner-played.png", cut: { x: 0.216, y: 0.094, side: 0.894 } },
  { id: "link_tiles", from: "desktop--link_tiles-played.png", cut: { x: 0.216, y: 0.183, side: 0.713 } },
  { id: "star_flock", from: "desktop--star_flock-played.png", cut: { x: 0.2555, y: 0.18, side: 0.7686 } },
  { id: "bomb_factory", from: "desktop--bomb_factory-early.png", cut: { x: 0.105, y: 0.305, side: 0.672 } },
  { id: "board", from: "phone-landscape--page-card-pho_nghe-play.png", cut: { x: 0.344, y: 0, side: 1 } },
];

const ENCODE = async ({ base64, cut, side, limit }) => {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const size = Math.round(cut.side * image.height);
  const canvas = Object.assign(document.createElement("canvas"), { width: side, height: side });
  const pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, Math.round(cut.x * image.width), Math.round(cut.y * image.height), size, size, 0, 0, side, side);
  for (let quality = 0.9; quality > 0.2; quality -= 0.05) {
    const url = canvas.toDataURL("image/webp", quality);
    const body = url.slice(url.indexOf(",") + 1);
    if (url.startsWith("data:image/webp") && (body.length * 3) / 4 <= limit) return { body, quality };
  }
  return null;
};

async function cover(page, png, cut, out, id) {
  const made = await page.evaluate(ENCODE, { base64: png.toString("base64"), cut, side: SIDE, limit: LIMIT });
  if (!made) throw new Error(`${id}: no WebP under ${LIMIT} bytes`);
  const file = path.join(out, "covers", `${id}.webp`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(made.body, "base64"));
  return { file, bytes: fs.statSync(file).size, quality: Number(made.quality.toFixed(2)) };
}

const PREVIEW = { width: 1200, height: 630, limit: 120000 };
const STRIP = { height: 56, line: 5 };
const LINE = 5;
const ROUND = 28;

function places(count) {
  const top = STRIP.height + STRIP.line, free = PREVIEW.height - top, margin = 16, gap = 12;
  const rows = count > 1 ? 2 : 1, columns = count / rows, side = Math.floor((free - 2 * margin - (rows - 1) * gap) / rows);
  const left = (PREVIEW.width - columns * side - (columns - 1) * gap) / 2;
  return Array.from({ length: count }, (_, i) => ({ x: left + (i % columns) * (side + gap), y: top + margin + Math.floor(i / columns) * (side + gap), side }));
}

const COMPOSE = async ({ covers, places, strip, line, round, width, height, limit }) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const pen = canvas.getContext("2d"), square = strip.height / 2;
  pen.imageSmoothingQuality = "high";
  pen.fillStyle = "#f6ead2";
  pen.fillRect(0, 0, width, height);
  for (let x = 0; x < width; x += square) {
    for (const row of [0, 1]) {
      pen.fillStyle = (x / square + row) % 2 ? "#e6c9a4" : "#f4e7cf";
      pen.fillRect(x, row * square, square, square);
    }
  }
  pen.fillStyle = "#07060c";
  pen.fillRect(0, strip.height, width, strip.line);
  for (const [i, { x, y, side }] of places.entries()) {
    const bytes = Uint8Array.from(atob(covers[i]), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: "image/webp" }));
    pen.fillStyle = "#07060c";
    pen.beginPath();
    pen.roundRect(x, y, side, side, round);
    pen.fill();
    pen.save();
    pen.beginPath();
    pen.roundRect(x + line, y + line, side - 2 * line, side - 2 * line, round - line);
    pen.clip();
    pen.drawImage(image, x + line, y + line, side - 2 * line, side - 2 * line);
    pen.restore();
  }
  for (let percent = 95; percent > 20; percent -= 1) {
    const url = canvas.toDataURL("image/jpeg", percent / 100);
    const body = url.slice(url.indexOf(",") + 1);
    if (url.startsWith("data:image/jpeg") && (body.length * 3) / 4 <= limit) return { body, quality: percent / 100 };
  }
  return null;
};

async function preview(page, covers, out, id) {
  const made = await page.evaluate(COMPOSE, { covers: covers.map((file) => fs.readFileSync(file, "base64")), places: places(covers.length), strip: STRIP, line: LINE, round: ROUND, ...PREVIEW });
  if (!made) throw new Error(`${id}: no JPEG under ${PREVIEW.limit} bytes`);
  const file = path.join(out, "previews", `${id}.jpg`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(made.body, "base64"));
  return { file, bytes: fs.statSync(file).size, quality: made.quality };
}

async function hubCovers(launch, out) {
  const ready = HUB.filter((c) => fs.existsSync(path.join(out, c.from)));
  const made = HUB.filter((c) => !ready.includes(c)).map(({ id, from }) => ({ id, error: `its picture ${from} is not in ${out}` }));
  if (!ready.length) return made;
  const browser = await launch();
  try {
    const page = await (await browser.newContext()).newPage();
    for (const { id, from, cut } of ready) made.push({ id, from, ...(await cover(page, fs.readFileSync(path.join(out, from)), cut, out, id)) });
    return made;
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { cover, preview, hubCovers };
