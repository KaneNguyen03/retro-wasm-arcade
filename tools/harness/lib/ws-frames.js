"use strict";

const crypto = require("crypto");

/** A masked WebSocket text frame from a client (RFC 6455, section 5.2). */
function textFrame(text, mask = crypto.randomBytes(4)) {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([head, mask, Buffer.from(payload.map((b, i) => b ^ mask[i % 4]))]);
}

/** The whole unmasked frames at the start of `buffer` from a server, and the bytes left after them: `{ frames: [{ op, payload }], rest }`. A close frame's payload starts with its code. */
function readFrames(buffer) {
  const frames = [];
  let rest = buffer;
  while (rest.length >= 2) {
    let length = rest[1] & 0x7f;
    let start = 2;
    if (length === 126) {
      if (rest.length < 4) break;
      length = rest.readUInt16BE(2);
      start = 4;
    } else if (length === 127) {
      if (rest.length < 10) break;
      length = Number(rest.readBigUInt64BE(2));
      start = 10;
    }
    if (rest.length < start + length) break;
    frames.push({ op: rest[0] & 0x0f, payload: rest.subarray(start, start + length) });
    rest = rest.subarray(start + length);
  }
  return { frames, rest };
}

module.exports = { textFrame, readFrames };
