"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { textFrame, readFrames } = require("./ws-frames");

const unmask = (frame, start) => Buffer.from(frame.subarray(start + 4).map((b, i) => b ^ frame[start + i % 4]));

test("a text frame is masked, final, and carries its length in one byte or three", () => {
  const short = textFrame('{"t":"x"}', Buffer.from([1, 2, 3, 4]));
  assert.deepStrictEqual([short[0], short[1], unmask(short, 2).toString()], [0x81, 0x80 | 9, '{"t":"x"}']);
  const long = textFrame("y".repeat(300), Buffer.from([9, 8, 7, 6]));
  assert.deepStrictEqual([long[1], long.readUInt16BE(2), unmask(long, 4).toString()], [0x80 | 126, 300, "y".repeat(300)]);
});

test("frames from the server are read whole, a close with its code, and a partial frame is left for later", () => {
  const close = Buffer.concat([Buffer.from([0x88, 2 + 4]), Buffer.from([4008 >> 8, 4008 & 255]), Buffer.from("over")]);
  const text = Buffer.concat([Buffer.from([0x81, 126, 0, 200]), Buffer.alloc(200, 97)]);
  const { frames, rest } = readFrames(Buffer.concat([text, close, Buffer.from([0x81, 5, 104])]));
  assert.deepStrictEqual(frames.map((f) => [f.op, f.payload.length]), [[1, 200], [8, 6]]);
  assert.deepStrictEqual([frames[1].payload.readUInt16BE(0), frames[1].payload.subarray(2).toString(), rest.length], [4008, "over", 3]);
  assert.deepStrictEqual(readFrames(Buffer.from([0x81])).frames, []);
});
