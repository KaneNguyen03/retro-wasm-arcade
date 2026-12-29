
let ctx = null, bus = null, noise = null, level = 1;
const last = {}, GAIN = .85;

const build = c => {
  const out = c.createGain(), squeeze = c.createDynamicsCompressor();
  out.gain.value = GAIN * level;
  squeeze.threshold.value = -9;
  squeeze.ratio.value = 6;
  squeeze.release.value = .12;
  out.connect(squeeze).connect(c.destination);
  const hiss = c.createBuffer(1, c.sampleRate, c.sampleRate), data = hiss.getChannelData(0);
  let seed = 7;
  for (let i = 0; i < data.length; i++) { seed = seed * 48271 % 2147483647; data[i] = seed / 1073741824 - 1; }
  return { out, hiss };
};

const shape = (c, gain, t, d, attack) => {
  gain.gain.setValueAtTime(.0001, t);
  return v => {
    gain.gain.exponentialRampToValueAtTime(v, t + attack);
    gain.gain.exponentialRampToValueAtTime(v * .03, t + d);
    gain.gain.linearRampToValueAtTime(0, t + d + .015);
  };
};
const tone = (c, out, { at = 0, f, g = f, d = .2, v = .3, type = 'triangle', attack = .004 }) => {
  const t = c.currentTime + at, o = c.createOscillator(), a = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, g), t + d);
  shape(c, a, t, d, attack)(v);
  o.connect(a).connect(out);
  o.start(t);
  o.stop(t + d + .02);
};
const hush = (c, out, { at = 0, f, g = f, d = .2, v = .3, q = 1, type = 'bandpass', attack = .003 }) => {
  const t = c.currentTime + at, s = c.createBufferSource(), b = c.createBiquadFilter(), a = c.createGain();
  s.buffer = noise;
  s.loop = true;
  b.type = type;
  b.Q.value = q;
  b.frequency.setValueAtTime(f, t);
  b.frequency.exponentialRampToValueAtTime(g, t + d);
  shape(c, a, t, d, attack)(v);
  s.connect(b).connect(a).connect(out);
  s.start(t, at % 1);
  s.stop(t + d + .02);
};
const NOTE = n => 440 * 2 ** ((n - 69) / 12);

const SOUNDS = {
  tap: v => v.tone({ f: 620, g: 880, d: .07, v: .16 }),
  turn: v => [76, 81].forEach((n, i) => v.tone({ at: i * .11, f: NOTE(n), d: .22, v: .22 })),
  rattle: v => { v.hush({ f: 2600, g: 2100, d: .035, v: .30, q: 5 }); v.tone({ f: 900, g: 640, d: .03, v: .08, type: 'square' }); },
  dice: v => [0, .09].forEach(at => { v.hush({ at, f: 1500, g: 700, d: .07, v: .5, q: 2 }); v.tone({ at, f: 260, g: 130, d: .10, v: .4 }); }),
  aim: v => [79, 86].forEach((n, i) => v.tone({ at: i * .09, f: NOTE(n), d: .26, v: .16, type: 'sine' })),
  step: v => { v.hush({ f: 420, g: 180, d: .07, v: .42, type: 'lowpass' }); v.tone({ f: 120, g: 62, d: .08, v: .34 }); v.hush({ f: 3600, d: .025, v: .06, q: 8 }); },
  coinIn: v => [88, 93, 88, 95, 100].forEach((n, i) => v.tone({ at: i * .07, f: NOTE(n), d: .16, v: .16, type: 'sine' })),
  coinOut: v => [93, 88, 84, 79].forEach((n, i) => v.tone({ at: i * .08, f: NOTE(n), d: .16, v: .16, type: 'sine' })),
  hammer: (v, n = 0) => { v.tone({ f: 190, g: 70, d: .14, v: .5 }); v.hush({ f: 2200, g: 900, d: .06, v: .4, q: 2 }); for (const m of [1, 1.51, 2.76]) v.tone({ f: (880 + n * 110) * m, d: .22 / m, v: .12, type: 'sine' }); },
  built: v => [72, 76, 79, 84].forEach((n, i) => v.tone({ at: i * .07, f: NOTE(n), d: .32, v: .2 })),
  hotel: v => [67, 72, 76, 79, 84, 88].forEach((n, i) => { v.tone({ at: i * .10, f: NOTE(n), d: .5, v: .18 }); v.tone({ at: i * .10, f: NOTE(n - 12), d: .4, v: .09, type: 'square' }); }),
  plant: v => { v.tone({ f: 160, g: 60, d: .18, v: .5 }); v.hush({ f: 900, g: 300, d: .14, v: .32, type: 'lowpass' }); },
  stamp: v => { v.tone({ f: 150, g: 52, d: .16, v: .6 }); v.hush({ f: 1700, g: 500, d: .07, v: .5, q: 1.5 }); [91, 98].forEach((n, i) => v.tone({ at: .10 + i * .07, f: NOTE(n), d: .30, v: .16, type: 'sine' })); },
  smash: v => { v.tone({ f: 130, g: 34, d: .55, v: .8 }); v.hush({ f: 3400, g: 220, d: .6, v: .55, type: 'lowpass' }); for (let i = 0; i < 6; i++) v.hush({ at: .12 + i * .07, f: 2600 - i * 260, d: .05, v: .2, q: 6 }); },
  ignite: v => v.hush({ f: 240, g: 900, d: .42, v: .9, attack: .28, type: 'lowpass' }),
  fly: (v, d = 1.6) => { v.hush({ f: 500, g: 2100, d: d * .55, v: .8, attack: d * .18, q: .7 }); v.hush({ at: d * .45, f: 2100, g: 320, d: d * .6, v: .7, attack: d * .1, q: .7 }); },
  land: v => { v.tone({ f: 110, g: 32, d: .4, v: .8 }); v.hush({ f: 1300, g: 160, d: .32, v: .5, type: 'lowpass' }); },
  hop: v => v.tone({ f: 280, g: 620, d: .2, v: .16, type: 'square' }),
  drop: v => { v.tone({ f: 130, g: 55, d: .16, v: .5 }); v.hush({ f: 700, g: 240, d: .1, v: .3, type: 'lowpass' }); },
  hit: v => { v.tone({ f: 210, g: 68, d: .13, v: .6 }); v.hush({ f: 1500, g: 500, d: .08, v: .55, q: 1.4 }); v.tone({ f: 1240, d: .12, v: .07, type: 'sine' }); },
  big: v => { v.tone({ f: 170, g: 38, d: .42, v: .7 }); v.hush({ f: 2600, g: 260, d: .34, v: .5, type: 'lowpass' }); v.tone({ f: 740, g: 180, d: .22, v: .14, type: 'square' }); },
  clash: v => { for (const m of [1, 1.42, 2.13, 2.9]) v.tone({ f: 980 * m, d: .5 / m, v: .13, type: 'sine' }); v.hush({ f: 4200, g: 2400, d: .12, v: .35, q: 2 }); },
  fall: v => { v.tone({ f: 520, g: 120, d: .32, v: .16, type: 'square' }); v.tone({ at: .26, f: 110, g: 40, d: .26, v: .6 }); },
  launch: v => v.tone({ f: 300, g: 1900, d: .6, v: .2, type: 'square' }),
  poof: v => v.hush({ f: 1200, g: 300, d: .22, v: .7, attack: .03 }),
  home: v => [72, 79].forEach((n, i) => v.tone({ at: i * .09, f: NOTE(n), d: .24, v: .24 })),
  alert: v => [0, .13].forEach((at, i) => { v.tone({ at, f: i ? 990 : 740, d: .15, v: .24, type: 'square' }); v.tone({ at, f: i ? 495 : 370, d: .15, v: .2 }); }),
  verdict: v => { v.tone({ f: 96, g: 40, d: .5, v: .8 }); v.hush({ f: 3000, g: 300, d: .3, v: .4, type: 'lowpass' }); },
  cheer: v => [79, 84, 88].forEach((n, i) => v.tone({ at: i * .08, f: NOTE(n), d: .2, v: .13, type: 'square' })),
  lost: v => [67, 63, 58].forEach((n, i) => v.tone({ at: i * .17, f: NOTE(n), g: NOTE(n - 1), d: .28, v: .22 })),
  card: v => { v.hush({ f: 900, g: 4200, d: .22, v: .28, attack: .08 }); [84, 91, 96].forEach((n, i) => v.tone({ at: .18 + i * .06, f: NOTE(n), d: .3, v: .11, type: 'sine' })); },
  crown: v => [72, 79, 84, 91].forEach((n, i) => v.tone({ at: i * .08, f: NOTE(n), d: .36, v: .15 })),
  stop: v => { v.tone({ f: 330, g: 300, d: .16, v: .2, type: 'square' }); v.tone({ at: .18, f: 220, g: 200, d: .26, v: .2, type: 'square' }); },
  alarm: v => [0, .22, .44].forEach(at => { v.tone({ at, f: 780, d: .10, v: .2, type: 'square' }); v.tone({ at: at + .11, f: 590, d: .10, v: .2, type: 'square' }); }),
  out: v => [60, 56, 53, 48].forEach((n, i) => v.tone({ at: i * .2, f: NOTE(n), g: NOTE(n - 1), d: .42, v: .26 })),
  win: v => [[72, 0], [72, .14], [72, .28], [76, .42], [74, .66], [76, .80], [79, .94], [84, 1.12]].forEach(([n, at]) => { v.tone({ at, f: NOTE(n), d: at > 1 ? .9 : .24, v: .2, type: 'square' }); v.tone({ at, f: NOTE(n - 12), d: at > 1 ? .9 : .24, v: .22 }); }),
};

export const names = Object.keys(SOUNDS);

export const unlock = () => {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio || level === 0) return;
  if (!ctx) {
    ctx = new Audio();
    bus = build(ctx);
    noise = bus.hiss;
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
};

export const rest = () => { if (ctx?.state === 'running') ctx.suspend().catch(() => {}); };
export const wake = () => { if (ctx && level) ctx.resume().catch(() => {}); };

export const setVolume = v => {
  level = v;
  if (bus) bus.out.gain.value = GAIN * v;
};

export const play = (name, value) => {
  if (!ctx || !level || ctx.state !== 'running' || !SOUNDS[name]) return;
  if (ctx.currentTime - (last[name] ?? -1) < .03) return;
  last[name] = ctx.currentTime;
  SOUNDS[name]({ tone: o => tone(ctx, bus.out, o), hush: o => hush(ctx, bus.out, o) }, value);
};

const LEAD = .5;
export const measure = async name => {
  const c = new OfflineAudioContext(1, 48000 * 3.2, 48000), own = build(c), was = noise;
  noise = own.hiss;
  const late = o => ({ ...o, at: (o.at || 0) + LEAD });
  SOUNDS[name]({ tone: o => tone(c, own.out, late(o)), hush: o => hush(c, own.out, late(o)) });
  noise = was;
  const data = (await c.startRendering()).getChannelData(0);
  let peak = 0, sum = 0, end = 0;
  data.forEach((x, i) => { const a = Math.abs(x); peak = Math.max(peak, a); sum += x * x; if (a > .002) end = i; });
  return { name, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / Math.max(1, end - LEAD * 48000)).toFixed(3), seconds: +(end / 48000 - LEAD).toFixed(2) };
};
