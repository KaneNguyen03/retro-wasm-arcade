const CSS = `
#perf { position: fixed; z-index: 3; display: flex; gap: 2px 12px; padding: 5px; border-radius: 8px; background: rgba(7, 6, 12, .8); color: #fff; font-size: 13px; line-height: 1.3; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; pointer-events: none }
.wide #perf { flex-direction: column; top: calc(112px + var(--st)); right: calc(10px + var(--sr)); width: 150px; max-height: calc(100dvh - 122px - var(--st) - var(--sb)); overflow: hidden }
.tall #perf { flex-flow: row wrap; align-items: center; top: calc(var(--under, 0px) + 50px); left: calc(6px + var(--sl)); right: calc(6px + var(--sr)) }
#perf p { display: contents }
#perf button { flex: none; min-width: 48px; height: 44px; padding: 0 2px; border: 2px solid #fff; border-radius: 8px; background: #2a3044; color: #fff; pointer-events: auto }
body:has(#start:not([hidden])):has(#room[hidden]) #perf { z-index: 9 }`;
const EVERY_MS = 1000, WIDE = 150, LEAST = 56, GAP = 6;
const whole = n => Math.round(n).toLocaleString('en-US');

const gpuOf = renderer => {
  const gl = renderer.getContext(), more = gl.getExtension('WEBGL_debug_renderer_info');
  return gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || 'GPU not told';
};

export const beside = ({ from, to, left, right }) => {
  const before = left - GAP - from, after = to - right - GAP, width = Math.min(WIDE, Math.max(before, after));
  return width < LEAST ? null : { width, left: after < before ? from : to - width };
};

export const panel = view => {
  const style = document.createElement('style'), box = document.createElement('div'), copy = document.createElement('button'), list = document.createElement('p');
  let gaps = [], last = 0, renderer = null, frame = 0, gpu = '', line = '';
  style.textContent = CSS;
  box.id = 'perf';
  copy.textContent = 'Copy';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(line); copy.textContent = 'Copied'; } catch { copy.textContent = 'Not copied'; }
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  };
  const place = () => {
    const [card, seats, tools] = ['#card', '#seats', '#tools'].map(q => document.querySelector(q)), { style } = box;
    style.left = style.right = style.width = style.visibility = '';
    if (!document.body.classList.contains('wide') || !card.offsetWidth) return;
    const { left, width } = card.getBoundingClientRect(), middle = left + width / 2, half = card.offsetWidth / 2;
    const spot = beside({ from: seats.getBoundingClientRect().right + GAP, to: tools.getBoundingClientRect().right, left: middle - half, right: middle + half });
    if (!spot) { style.visibility = 'hidden'; return; }
    style.left = spot.left + 'px';
    style.right = 'auto';
    style.width = spot.width + 'px';
  };
  const beat = now => {
    if (last) gaps.push(now - last);
    last = now;
    requestAnimationFrame(beat);
  };
  const report = () => {
    const seen = view(), total = gaps.reduce((n, g) => n + g, 0);
    const facts = total ? [`${(gaps.length * 1000 / total).toFixed(0)} fps`, `worst ${Math.max(...gaps).toFixed(0)} ms`] : ['no frames'];
    gaps = [];
    if (seen) {
      if (seen.renderer != renderer) { renderer = seen.renderer; frame = 0; gpu = gpuOf(renderer); }
      const { render } = renderer.info, { width, height } = renderer.domElement;
      facts.push(`${whole(render.triangles)} triangles`, `${whole(render.calls)} draw calls`, `${Math.max(0, render.frame - frame)} frames drawn`, `DPR ${+devicePixelRatio.toFixed(2)}`, `canvas ${width}x${height}`, `quality ${seen.quality.level} (0 is best)`, gpu);
      frame = render.frame;
    } else facts.push('no 3D view');
    line = facts.join(', ');
    list.replaceChildren(...facts.map(text => Object.assign(document.createElement('span'), { textContent: text })));
    place();
  };
  document.addEventListener('visibilitychange', () => { gaps = []; last = 0; });
  document.head.append(style);
  box.append(copy, list);
  document.body.append(box);
  report();
  requestAnimationFrame(beat);
  setInterval(report, EVERY_MS);
  new ResizeObserver(place).observe(document.querySelector('#card'));
};
