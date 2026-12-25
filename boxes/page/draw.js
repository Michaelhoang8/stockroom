// ---- drawing ----
const INKS = ['#2f5bea', '#ffc92e', '#1c9d63', '#8b45d6', '#ff7a1a', '#12a8c4', '#e8488f', '#7d8c1f'];
const PEANUTS = ['#ffffff', '#c9f0d6', '#ffd0dc'];
const shade = (hex, by) => `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * by)).join(' ')})`;
/** The same numbers every time, so peanuts stay put while the box turns. */
const steady = (seed) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x6d2b79f5) >>> 0) / 4294967296);

/** A box on a turntable. set({ tree, box, inks }) to change what's in it. */
function turntable(canvas) {
  const pen = canvas.getContext('2d');
  let turn = 0.62, tip = 0.5, now = null, drops = 1, upto = Infinity, grab = null, frame = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function draw() {
    const { width: w, height: h } = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!w) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, w, h);
    if (!now) return;
    const { box, tree, inks } = now, flap = Math.min(box[0], box[1]) * 0.32;
    const wide = Math.hypot(box[0], box[1]) + flap, tall = box[2] * Math.cos(tip) + Math.hypot(box[0], box[1]) * Math.sin(tip) + flap;
    const zoom = Math.min((w * 0.94) / Math.max(wide, 34), (h * 0.9) / Math.max(tall, 28));
    const c = Math.cos(turn), s = Math.sin(turn), up = Math.cos(tip), lean = Math.sin(tip);
    // x goes right and away, y goes left and away, z goes up. We look from the front corner.
    const at = (x, y, z) => { const p = x - box[0] / 2, q = y - box[1] / 2, r = z - box[2] / 2; return [w / 2 + (p * c - q * s) * zoom, h / 2 + ((-p * s - q * c) * lean - r * up) * zoom + flap * zoom * 0.2]; };
    const face = (points, fill, edge = 1.5, ink = '#16130f') => {
      pen.beginPath(); points.forEach((p, i) => pen[i ? 'lineTo' : 'moveTo'](...at(...p))); pen.closePath();
      if (fill) { pen.fillStyle = fill; pen.fill(); }
      if (edge) { pen.strokeStyle = ink; pen.lineWidth = edge; pen.lineJoin = 'round'; pen.stroke(); }
    };
    const [L, W, H] = box;
    // The floor's shadow, then the carton's bottom and two far sides.
    pen.save(); pen.filter = 'blur(10px)'; face([[-2, -2, -1], [L + 6, -2, -1], [L + 6, W + 6, -1], [-2, W + 6, -1]], 'rgb(22 19 15 / .22)', 0); pen.restore();
    face([[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0]], '#a87840');
    face([[L, 0, 0], [L, W, 0], [L, W, H], [L, 0, H]], '#b98849');
    face([[0, W, 0], [L, W, 0], [L, W, H], [0, W, H]], '#cc9d5f');
    face([[L, 0, H], [L, W, H], [L + flap, W * 0.96, H + flap * 0.55], [L + flap, W * 0.04, H + flap * 0.55]], '#d9ad72');
    face([[0, W, H], [L, W, H], [L * 0.96, W + flap, H + flap * 0.55], [L * 0.04, W + flap, H + flap * 0.55]], '#e2b980');

    let number = 0;
    const all = leaves(tree), things = all.filter((l) => l.thing !== undefined), room = all.reduce((sum, l) => sum + (l.empty ? volume(l.size) : 0), 0);
    const each = Math.max(46, room / 650), size = Math.min(3.1, Math.cbrt(each) * 0.62) * zoom, order = new Map(things.map((l, i) => [l, i]));
    const visit = (node) => {
      if (node.cut !== undefined) { const far = node.cut < 2 ? [node.second, node.first] : [node.first, node.second]; far.forEach(visit); return; } // the further one first, or the lower
      if (node.empty) return peanuts(node);
      const i = order.get(node), part = Math.max(0, Math.min(1, drops * (things.length + 1.5) - i));
      if (i >= upto || part <= 0) return;
      block(node.at, node.size, inks?.[node.thing] ?? INKS[node.thing % INKS.length], (1 - part) ** 2 * (H + 26), i + 1);
    };
    const block = ([x, y, z], [a, b, d], ink, lift, name) => {
      z += lift;
      const g = Math.min(0.25, a / 9, b / 9, d / 9), X = x + a - g, Y = y + b - g, Z = z + d;
      face([[x + g, y + g, z], [X, y + g, z], [X, y + g, Z], [x + g, y + g, Z]], ink);
      face([[x + g, y + g, z], [x + g, Y, z], [x + g, Y, Z], [x + g, y + g, Z]], shade(ink, 0.76));
      face([[x + g, y + g, Z], [X, y + g, Z], [X, Y, Z], [x + g, Y, Z]], shade(ink, 1.12));
      if (now.numbers) {
        const p = at(x + a / 2, y + b / 2, Z), tall = Math.max(13, Math.min(30, Math.min(a, b) * zoom * 0.42));
        pen.font = `700 ${tall}px Text, sans-serif`; pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.lineWidth = 4; pen.strokeStyle = '#16130f'; pen.fillStyle = '#fff';
        pen.strokeText(name, ...p); pen.fillText(name, ...p);
      }
    };
    const peanuts = ({ at: [x, y, z], size: [a, b, d] }) => {
      const some = Math.round((a * b * d) / each), random = steady(1 + x * 7919 + y * 104729 + z * 1299709 + a * 31 + number++), fill = Math.max(0, Math.min(1, (drops * (things.length + 1.5) - things.length) / 1.5));
      if (upto < things.length) return;
      const list = Array.from({ length: some }, () => { const m = Math.min(1.1, a / 2, b / 2, d / 2); return [x + m + random() * (a - 2 * m), y + m + random() * (b - 2 * m), z + m + random() * (d - 2 * m), random(), random()]; });
      list.sort((p, q) => q[0] + q[1] - q[2] * 0.6 - (p[0] + p[1] - p[2] * 0.6));
      for (const [px, py, pz, spin, tint] of list) {
        if (pz > z + d * fill) continue;
        const [u, v] = at(px, py, pz);
        pen.save(); pen.translate(u, v); pen.rotate(spin * 6.3); pen.lineCap = 'round';
        const curl = () => { pen.beginPath(); pen.moveTo(-size * 0.62, size * 0.18); pen.quadraticCurveTo(-size * 0.1, -size * 0.55, size * 0.62, size * 0.18); };
        curl(); pen.lineWidth = size * 0.92; pen.strokeStyle = '#8d7f6d'; pen.stroke();
        curl(); pen.lineWidth = size * 0.92 - 1.6; pen.strokeStyle = PEANUTS[Math.floor(tint * 3)]; pen.stroke();
        pen.restore();
      }
    };
    visit(tree);
    // The two near sides are cut away, so only their edges are left.
    pen.setLineDash([7, 6]);
    face([[0, 0, 0], [L, 0, 0], [L, 0, H], [0, 0, H]], null, 2);
    face([[0, 0, 0], [0, W, 0], [0, W, H], [0, 0, H]], null, 2);
    pen.setLineDash([]);
  }
  const play = () => {
    cancelAnimationFrame(frame);
    if (calm) { drops = 1; draw(); return; }
    const from = performance.now(), long = 500 + Math.min(1100, 160 * leaves(now.tree).length);
    const step = (t) => { drops = Math.min(1, (t - from) / long); draw(); if (drops < 1) frame = requestAnimationFrame(step); };
    frame = requestAnimationFrame(step);
  };
  canvas.addEventListener('pointerdown', (e) => { grab = [e.clientX, e.clientY, turn, tip]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!grab) return; turn = Math.max(0.12, Math.min(1.45, grab[2] - (e.clientX - grab[0]) / 220)); tip = Math.max(0.2, Math.min(1.2, grab[3] + (e.clientY - grab[1]) / 260)); draw(); });
  for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { grab = null; });
  new ResizeObserver(draw).observe(canvas);
  document.fonts.ready.then(draw);
  return { set(next, quiet) { now = next; upto = Infinity; if (quiet) { drops = 1; draw(); } else play(); }, upto(n) { upto = n; drops = 1; draw(); } };
}

/** A shut carton, drawn small, for the shelf. */
function carton([a, b, c], zoom) {
  const k = 0.42, w = a * zoom, h = c * zoom, dx = b * zoom * k, dy = b * zoom * k * 0.62, W = w + dx, H = h + dy, tape = Math.max(3, w * 0.09);
  return `<svg width="${(W + 4).toFixed(1)}" height="${(H + 4).toFixed(1)}" viewBox="-2 -2 ${(W + 4).toFixed(1)} ${(H + 4).toFixed(1)}" aria-hidden="true"><g stroke="#16130f" stroke-width="2" stroke-linejoin="round"><path d="M0 ${dy}h${w}v${h}H0Z" fill="#cc9d5f"/><path d="M0 ${dy}l${dx}${-dy}h${w}l${-dx} ${dy}Z" fill="#e2b980"/><path d="M${w} ${dy}l${dx}${-dy}v${h}l${-dx} ${dy}Z" fill="#a87840"/></g><path d="M${w / 2 - tape / 2} ${dy}l${dx}${-dy}h${tape}l${-dx} ${dy}v${Math.min(h * 0.4, 16)}h${-tape}Z" fill="#e2231a"/></svg>`;
}
