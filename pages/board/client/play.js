const [MODES, TEXT] = __DATA__;

const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi';
const t = TEXT[lang];
const INK = '#07060c';
const W = 320, H = 180;

const picture = ({ sky, colors }) => {
  const canvas = document.createElement('canvas'), scale = Math.min(devicePixelRatio || 1, 2), g = canvas.getContext('2d');
  canvas.width = W * scale;
  canvas.height = H * scale;
  canvas.setAttribute('aria-hidden', 'true');
  g.scale(scale, scale);
  const fill = g.createLinearGradient(0, 0, 0, H);
  fill.addColorStop(0, sky[0]);
  fill.addColorStop(1, sky[1]);
  g.fillStyle = fill;
  g.fillRect(0, 0, W, H);
  const at = (u, v) => [W / 2 + (u - v) * 62, 112 + (u + v) * 31];
  const quad = (color, ...corners) => {
    g.beginPath();
    for (const [u, v] of corners) g.lineTo(...at(u, v));
    g.closePath();
    g.fillStyle = color;
    g.fill();
  };
  quad('#5b4636', [-1.08, -1.08], [1.08, -1.08], [1.08, 1.08], [-1.08, 1.08]);
  quad('#9fcf7c', [-.62, -.62], [.62, -.62], [.62, .62], [-.62, .62]);
  for (let side = 0; side < 4; side++) {
    for (let i = 0; i < 6; i++) {
      const a = -1 + i / 3 + .02, b = a + 1 / 3 - .04;
      const spot = (along, deep) => [[along, deep - 1], [1 - deep, along], [-along, 1 - deep], [deep - 1, -along]][side];
      quad('#efe3c6', spot(a, 0), spot(b, 0), spot(b, .3), spot(a, .3));
      quad(colors[side], spot(a, .21), spot(b, .21), spot(b, .3), spot(a, .3));
    }
  }
  [[-.82, -.5], [.3, -.82], [.82, .3], [-.3, .82]].forEach(([u, v], i) => {
    const [x, y] = at(u, v);
    g.fillStyle = colors[i];
    g.strokeStyle = INK;
    g.lineWidth = 3;
    for (const shape of [() => g.roundRect(x - 9, y - 26, 18, 28, 6), () => g.arc(x, y - 34, 9, 0, 7)]) {
      g.beginPath();
      shape();
      g.fill();
      g.stroke();
    }
  });
  return canvas;
};

document.documentElement.lang = lang;
document.title = t.title;
for (const [id, key] of [['home', 'home'], ['title', 'title'], ['lead', 'lead'], ['pick', 'pick']]) document.getElementById(id).textContent = t[key];
const api = new URLSearchParams(location.search).get('api');
const button = document.getElementById('friends'), note = document.getElementById('with');
const point = friends => {
  const query = new URLSearchParams({ lang, ...(api ? { api } : {}), ...(friends ? { friends: 1 } : {}) });
  for (const { id } of MODES) document.getElementById(id).href = `../${id}/?${query}`;
  button.setAttribute('aria-pressed', friends);
  note.hidden = !friends;
};
button.textContent = t.friends;
note.textContent = t.with;
button.hidden = !window.arcadeNet?.board;
button.onclick = () => point(button.getAttribute('aria-pressed') != 'true');
point(false);
for (const mode of MODES) {
  const card = document.getElementById(mode.id);
  card.prepend(picture(mode));
  card.querySelector('span').textContent = mode[lang];
}
