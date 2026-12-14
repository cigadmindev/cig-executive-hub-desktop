// Liquid glass (Dec 2026, Round 1 glass pass). The look Brenner approved in
// the "Hub iPhone App: First Look" tests: the glass doesn't just frost what's
// behind it, it BENDS it - the background is pulled and curved at the edges
// of every pane, like looking through a thick lens, with a faint rainbow
// split where the light bends most.
//
// How: each pane gets its own displacement map, drawn to its exact size and
// corner radius (the edges push the background outward, the flat middle
// leaves it alone; the rim draws in what's just inside it), and an SVG filter that bends the backdrop through that
// map three times - a touch more for red than green than blue - and blends
// them back together. Panes of the same size share one filter.
//
// Only Chrome and Edge can bend the page behind a pane (html.lens, set in
// index.html). Safari and the iPhone app keep the frosted glass.

const NS = 'http://www.w3.org/2000/svg';
const SELECTOR = '[style*="var(--bg-card)"]:not(input):not(select):not(textarea), [style*="var(--bg-sidebar)"], [data-liquid]';
const made = new Map(); // key -> filter id
let defs = null;

function ensureDefs() {
  if (defs) return defs;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  defs = document.createElementNS(NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

// Signed distance from a point to a rounded box centred on 0,0.
function sdBox(px, py, hw, hh, r) {
  const qx = Math.abs(px) - hw + r;
  const qy = Math.abs(py) - hh + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

// The displacement map: red pushes sideways, green up and down, 128 = still.
function drawMap(w, h, r) {
  const s = 0.5; // half resolution is plenty: the browser smooths it back up
  const W = Math.max(8, Math.round(w * s)), H = Math.max(8, Math.round(h * s));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const hw = w / 2, hh = h / 2;
  const rr = Math.min(r, hw, hh);
  const bevel = Math.max(8, Math.min(26, Math.min(w, h) * 0.14));
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = (i + 0.5) / s - hw;
      const y = (j + 0.5) / s - hh;
      const d = -sdBox(x, y, hw, hh, rr); // depth inside the pane
      let R = 128, G = 128;
      if (d > 0 && d < bevel) {
        // Outward normal from the distance field's slope.
        const e = 0.75;
        const nx = sdBox(x + e, y, hw, hh, rr) - sdBox(x - e, y, hw, hh, rr);
        const ny = sdBox(x, y + e, hw, hh, rr) - sdBox(x, y - e, hw, hh, rr);
        const len = Math.hypot(nx, ny) || 1;
        const t = 1 - d / bevel;
        const m = t * t * (3 - 2 * t); // smooth, strongest right at the rim
        // Sample from further in: the background near the rim is pulled
        // and curved, and nothing is read from outside the pane. Plus a pull
        // toward the middle, so the bend shows on every side - the
        // background's lines run sideways, so a push along the left and
        // right edges alone would barely show (Dec 2026).
        const cl = Math.hypot(x, y) || 1;
        let vx = -(nx / len) - 0.7 * (x / cl);
        let vy = -(ny / len) - 0.7 * (y / cl);
        const vl = Math.hypot(vx, vy) || 1;
        vx /= vl;
        vy /= vl;
        R = 128 + vx * m * 127;
        G = 128 + vy * m * 127;
      }
      const k = (j * W + i) * 4;
      img.data[k] = R;
      img.data[k + 1] = G;
      img.data[k + 2] = 128;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

function filterFor(w, h, r) {
  const key = w + 'x' + h + 'r' + r;
  if (made.has(key)) return made.get(key);
  const id = 'lg-' + key;
  const f = document.createElementNS(NS, 'filter');
  f.setAttribute('id', id);
  f.setAttribute('x', '0');
  f.setAttribute('y', '0');
  f.setAttribute('width', String(w));
  f.setAttribute('height', String(h));
  f.setAttribute('filterUnits', 'userSpaceOnUse');
  f.setAttribute('primitiveUnits', 'userSpaceOnUse');
  f.setAttribute('color-interpolation-filters', 'sRGB');
  // Bigger panes bend a little more, so the effect reads at any size.
  const base = Math.max(14, Math.min(30, Math.min(w, h) * 0.16));
  const pass = (scale, row, name) =>
    `<feDisplacementMap in="s" in2="m" scale="${scale.toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="d${name}"></feDisplacementMap>` +
    `<feColorMatrix in="d${name}" type="matrix" values="${row}" result="${name}"></feColorMatrix>`;
  f.innerHTML =
    `<feImage href="${drawMap(w, h, r)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"></feImage>` +
    '<feGaussianBlur in="SourceGraphic" stdDeviation="0.6" result="s"></feGaussianBlur>' +
    pass(base, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', 'r') +
    pass(base * 0.94, '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', 'g') +
    pass(base * 0.88, '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', 'b') +
    '<feBlend in="r" in2="g" mode="screen" result="rg"></feBlend>' +
    '<feBlend in="rg" in2="b" mode="screen"></feBlend>';
  ensureDefs().appendChild(f);
  made.set(key, id);
  return id;
}

function fit(el) {
  // Glass inside glass stays plain (the outer pane already bends it).
  if (el.parentElement?.closest(SELECTOR)) { el.style.removeProperty('--lens'); return; }
  const w = Math.round(el.offsetWidth / 4) * 4;
  const h = Math.round(el.offsetHeight / 4) * 4;
  if (w < 24 || h < 24 || w > 2400 || h > 2400) { el.style.removeProperty('--lens'); return; }
  const r = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
  el.style.setProperty('--lens', `url(#${filterFor(w, h, r)})`);
}

export function initLiquidGlass() {
  const root = document.documentElement;
  if (!root.classList.contains('lens') || typeof ResizeObserver === 'undefined') return;
  const seen = new WeakSet();
  const ro = new ResizeObserver((entries) => entries.forEach((e) => fit(e.target)));
  const scan = () => {
    document.querySelectorAll(SELECTOR).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      ro.observe(el);
    });
  };
  let queued = false;
  const mo = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  });
  const start = () => { scan(); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) start();
  else window.addEventListener('DOMContentLoaded', start);
}
