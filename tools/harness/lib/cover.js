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

module.exports = { cover, hubCovers };
