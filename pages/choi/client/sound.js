const LEVEL = .5;
let ctx = null, out = null, hiss = null, wanted = true, resting = false;

export function wake() {
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Audio) return false;
  if (!ctx) {
    ctx = new Audio();
    out = ctx.createGain();
    out.gain.value = wanted ? LEVEL : 0;
    const squeeze = ctx.createDynamicsCompressor();
    squeeze.threshold.value = -14;
    squeeze.ratio.value = 4;
    out.connect(squeeze).connect(ctx.destination);
    hiss = ctx.createBuffer(1, 2 * ctx.sampleRate, ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0, seed = 7; i < data.length; i++) {
      seed = seed * 48271 % 2147483647;
      data[i] = seed / 1073741824 - 1;
    }
  }
  if (ctx.state != 'running' && !resting) ctx.resume().catch(() => {});
  return ctx.state == 'running';
}

export const parts = () => (ctx ? { ctx, out, hiss } : null);

export function rest(still) {
  resting = still;
  if (!ctx) return;
  (still ? ctx.suspend() : ctx.resume()).catch(() => {});
}

export function sound(on) {
  wanted = on;
  if (out) out.gain.setTargetAtTime(on ? LEVEL : 0, ctx.currentTime, resting ? .001 : .03);
}

const swell = (gain, t, d, v, attack) => {
  gain.gain.setValueAtTime(.0001, t);
  gain.gain.exponentialRampToValueAtTime(v, t + attack);
  gain.gain.exponentialRampToValueAtTime(v * .03, t + d);
  gain.gain.linearRampToValueAtTime(0, t + d + .02);
};

export function tone({ at = 0, f, g = f, d = .2, v = .2, type = 'triangle', attack = .01, cut = 20000 }) {
  if (!ctx || ctx.state != 'running') return;
  const t = ctx.currentTime + at, wave = ctx.createOscillator(), soft = ctx.createBiquadFilter(), gain = ctx.createGain();
  soft.frequency.value = cut;
  wave.type = type;
  wave.frequency.setValueAtTime(f, t);
  wave.frequency.exponentialRampToValueAtTime(Math.max(20, g), t + d);
  swell(gain, t, d, v, attack);
  wave.connect(soft).connect(gain).connect(out);
  wave.start(t);
  wave.stop(t + d + .05);
}

export function puff({ at = 0, f, g = f, d = .2, v = .2, q = 1, type = 'bandpass', attack = .01 }) {
  if (!ctx || ctx.state != 'running') return;
  const t = ctx.currentTime + at, air = ctx.createBufferSource(), band = ctx.createBiquadFilter(), gain = ctx.createGain();
  air.buffer = hiss;
  air.loop = true;
  band.type = type;
  band.Q.value = q;
  band.frequency.setValueAtTime(f, t);
  band.frequency.exponentialRampToValueAtTime(Math.max(20, g), t + d);
  swell(gain, t, d, v, attack);
  air.connect(band).connect(gain).connect(out);
  air.start(t, 2 * Math.random());
  air.stop(t + d + .05);
}

export const cheer = () => {
  for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
};

export function wires({ ctx, hiss }) {
  const gain = (to, level = 0) => {
    const node = ctx.createGain();
    node.gain.value = level;
    node.connect(to);
    return node;
  };
  const band = (to, type, f, q = 1) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = f;
    node.Q.value = q;
    node.connect(to);
    return node;
  };
  const wave = (to, type, f) => {
    const node = ctx.createOscillator();
    node.type = type;
    node.frequency.value = f;
    node.connect(to);
    node.start();
    return node;
  };
  const air = to => {
    const node = ctx.createBufferSource();
    node.buffer = hiss;
    node.loop = true;
    node.connect(to);
    node.start();
    return node;
  };
  return { gain, band, wave, air };
}
