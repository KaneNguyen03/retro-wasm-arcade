const CSS = `
#perf { position: fixed; z-index: 3; display: flex; gap: 2px 12px; padding: 6px 8px; border-radius: 8px; background: rgba(7, 6, 12, .8); color: #fff; font-size: 13px; line-height: 1.3; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; pointer-events: none }
.wide #perf { flex-direction: column; top: calc(112px + var(--st)); right: calc(10px + var(--sr)); width: 150px }
.tall #perf { flex-flow: row wrap; align-items: center; top: calc(var(--under, 0px) + 50px); left: calc(6px + var(--sl)); right: calc(6px + var(--sr)) }
#perf button { min-width: 72px; height: 44px; border: 2px solid #fff; border-radius: 8px; background: #2a3044; color: #fff; pointer-events: auto }
body:has(#start:not([hidden])):has(#room[hidden]) #perf { z-index: 9 }`;
const EVERY_MS = 1000;
const whole = n => Math.round(n).toLocaleString('en-US');

const gpuOf = renderer => {
  const gl = renderer.getContext(), more = gl.getExtension('WEBGL_debug_renderer_info');
  return gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || 'GPU not told';
};

export const panel = view => {
  const style = document.createElement('style'), box = document.createElement('div'), copy = document.createElement('button');
  let gaps = [], last = 0, renderer = null, frame = 0, gpu = '', line = '';
  style.textContent = CSS;
  box.id = 'perf';
  copy.textContent = 'Copy';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(line); copy.textContent = 'Copied'; } catch { copy.textContent = 'Not copied'; }
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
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
      facts.push(`${whole(render.triangles)} triangles`, `${whole(render.calls)} draw calls`, `${render.frame - frame} frames drawn`, `DPR ${+devicePixelRatio.toFixed(2)}`, `canvas ${width}x${height}`, `quality ${seen.quality.level} (0 is best)`, gpu);
      frame = render.frame;
    } else facts.push('no 3D view');
    line = facts.join(', ');
    box.replaceChildren(...facts.map(text => Object.assign(document.createElement('span'), { textContent: text })), copy);
  };
  document.addEventListener('visibilitychange', () => { gaps = []; last = 0; });
  document.head.append(style);
  document.body.append(box);
  report();
  requestAnimationFrame(beat);
  setInterval(report, EVERY_MS);
};
