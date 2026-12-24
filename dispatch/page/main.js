const $ = (id) => document.getElementById(id), NS = "http://www.w3.org/2000/svg";
const el = (p, n, a, t) => {
  const e = document.createElementNS(NS, n);
  for (const k in a) e.setAttribute(k, a[k]);
  if (t != null) e.textContent = t;
  p.append(e);
  return e;
};
const roads = network(DATA);
const start = new URLSearchParams(location.search);
const state = { from: start.get("from") ?? "Calgary", to: start.get("to") ?? "Toronto", stops: (start.get("stops") ?? "Regina").split(",").filter(Boolean), skip: false };
const NAMES = ["Day 1", "Day 2", "Day 3", "Day 4", "Day 5", "Day 6", "Day 7", "Day 8", "Day 9", "Day 10"];
const clock = (q) => `${Math.floor((q % DAY) / Q)}:${String(((q % DAY) % Q) * 15).padStart(2, "0")}`;
const long = (q) => {
  const h = Math.floor(q / Q), m = (q % Q) * 15;
  return `${h} h${m ? ` ${m} min` : ""}`;
};

function trip() {
  const route = roads.order(state.from, state.stops, state.to), speed = +$("speed").value;
  const legs = route.slice(1).map((c, i) => roads.km(route[i], c));
  const jobs = [["work", Q]];
  legs.forEach((km) => jobs.push(["drive", Math.max(1, Math.round((km / speed) * Q))], ["work", Q]));
  return { route, legs, jobs, km: legs.reduce((a, b) => a + b, 0) };
}

// ---------- map: a plain conic view, so Canada looks like Canada ----------
const rad = Math.PI / 180, n = Math.sin(56 * rad);
const project = ([x, y]) => {
  const r = Math.cos(56 * rad) / n - (y - 56) * rad, a = n * (x + 96) * rad;
  return [r * Math.sin(a) * 1000, (r * Math.cos(a) - Math.cos(56 * rad) / n) * 1000];
};
const line = (points) => "M" + points.map((p) => project(p).map((v) => v.toFixed(1)).join(" ")).join("L");
function map(route) {
  const s = $("map"), small = innerWidth <= 900;
  s.replaceChildren();
  const path = route.slice(1).flatMap((c, i) => roads.path(route[i], c)), spots = path.map(project);
  const xs = spots.map((p) => p[0]), ys = spots.map((p) => p[1]);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.max(x1 - x0, (y1 - y0) * 1.55, 90) * (small ? 1.42 : 1.3), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const w = 900, h = small ? 640 : 580, k = w / size;
  const g = el(s, "g", { transform: `translate(${w / 2 - cx * k} ${h / 2 - cy * k}) scale(${k})` });
  s.setAttribute("viewBox", `0 0 ${w} ${h}`);
  for (const [, , , pts] of DATA.roads) el(g, "path", { d: line(pts), fill: "none", stroke: "#ffffff", "stroke-opacity": 0.32, "stroke-width": 1.6 / k });
  el(g, "path", { d: line(path), fill: "none", stroke: "#fff", "stroke-width": 11 / k, "stroke-linejoin": "round", "stroke-linecap": "round" });
  el(g, "path", { d: line(path), fill: "none", stroke: "#ffcd38", "stroke-width": 5 / k, "stroke-linejoin": "round" });
  const placed = [];
  for (const c of [...new Set(route)]) {
    const [x, y] = project(roads.at(c)), X = w / 2 + (x - cx) * k, Y = h / 2 + (y - cy) * k;
    el(s, "circle", { cx: X, cy: Y, r: 9, fill: "#005c3f", stroke: "#fff", "stroke-width": 4 });
    const below = placed.some(([a, b]) => Math.abs(a - X) < 150 && Math.abs(b - (Y - 20)) < 34), ty = below ? Y + (small ? 46 : 34) : Y - 20;
    placed.push([X, ty]);
    el(s, "text", { x: Math.max(60, Math.min(w - 60, X)), y: ty, "text-anchor": "middle", stroke: "#005c3f", "stroke-width": 6, "paint-order": "stroke" }, c);
  }
  return { path, place: (q) => q };
}
// Where the truck is after so many kilometres, named by the nearest city.
function rests(log, route, begin) {
  const speed = +$("speed").value / Q, path = route.slice(1).flatMap((c, i) => roads.path(route[i], c)), out = [];
  const far = [0];
  const gap = ([a, b], [c, d]) => Math.hypot((a - c) * Math.cos(((b + d) / 2) * rad), b - d) * 111.2;
  path.slice(1).forEach((p, i) => far.push(far[i] + gap(path[i], p)));
  const scale = far.at(-1) / Math.max(1, log.filter(([x]) => x === "drive").reduce((a, [, m]) => a + m, 0) * speed);
  let km = 0, t = begin;
  for (const [status, m] of log) {
    if (status === "drive") km += m * speed;
    if (status === "off" && m >= 8 * Q) {
      const at = path[Math.max(0, far.findIndex((f) => f >= km * scale))] ?? path.at(-1);
      const near = roads.cities.map((c) => [gap(roads.at(c), at), c]).sort((a, b) => a[0] - b[0])[0];
      out.push({ at, near, t, m });
    }
    t += m;
  }
  return out;
}

// ---------- the driver's log ----------
function days(log, begin, found) {
  const box = $("days");
  box.replaceChildren();
  const end = begin + log.reduce((a, [, m]) => a + m, 0), rows = { off: 0, drive: 1, work: 2 };
  const all = [["off", begin], ...log, ["off", DAY - (end % DAY || DAY)]].filter((x) => x[1] > 0);
  for (let d = 0; d * DAY < end; d++) {
    const s = el(box, "svg", { viewBox: "0 0 1180 128", role: "img", "aria-label": `Log for day ${d + 1}` }), X = (q) => 150 + (q / DAY) * 930;
    el(s, "text", { x: 0, y: 18, style: "font-weight:800;font-size:18px" }, `Day ${d + 1}`);
    ["Off duty", "Driving", "Other work"].forEach((t, r) => el(s, "text", { x: 142, y: 45 + r * 32, "text-anchor": "end" }, t));
    for (let h = 0; h <= 24; h++) {
      el(s, "path", { d: `M${X(h * Q)} 24V120`, stroke: "#14241d", "stroke-opacity": h % 6 ? 0.16 : 0.5 });
      if (h % 3 === 0) el(s, "text", { x: X(h * Q), y: 17, "text-anchor": "middle" }, h === 12 ? "Noon" : h % 24 ? `${h}:00` : "Midnight");
    }
    for (let r = 0; r < 4; r++) el(s, "path", { d: `M150 ${24 + r * 32}H1080`, stroke: "#14241d", "stroke-opacity": 0.35 });
    for (const f of found) {
      const a = Math.max(f.from, d * DAY), b = Math.min(f.to, (d + 1) * DAY);
      if (a < b) el(s, "rect", { x: X(a - d * DAY), y: 24, width: X(b - d * DAY) - X(a - d * DAY), height: 96, fill: "#ff5a44", "fill-opacity": 0.28 / Math.max(1, found.length / 2) });
    }
    let t = 0, path = "", totals = [0, 0, 0];
    for (const [status, m] of all) {
      const a = Math.max(t, d * DAY), b = Math.min(t + m, (d + 1) * DAY);
      if (a < b) {
        const y = 40 + rows[status] * 32;
        path += `${path ? "L" : "M"}${X(a - d * DAY)} ${y}L${X(b - d * DAY)} ${y}`;
        totals[rows[status]] += b - a;
      }
      t += m;
    }
    el(s, "path", { d: path, fill: "none", stroke: "#005c3f", "stroke-width": 5, "stroke-linejoin": "round", "stroke-linecap": "round" });
    totals.forEach((v, r) => el(s, "text", { x: 1176, y: 46 + r * 32, "text-anchor": "end", style: "font-weight:700" }, long(v)));
  }
}

function hours(jobs, used, mine) {
  const s = $("hours"), out = [];
  const draw = () => {
    s.replaceChildren();
    const lo = Math.min(...out), hi = Math.max(...out), X = (i) => 20 + i * 28.6, top = 40, H = 230, base = lo - Math.max(2 * Q, (hi - lo) * 0.35), Y = (v) => top + H - ((v - base) / (hi - base || 1)) * H;
    out.forEach((v, i) => {
      const on = i === Math.floor(mine);
      el(s, "rect", { x: X(i), y: Y(v), width: 22, height: top + H - Y(v), fill: on ? "#ffcd38" : "#fff", "fill-opacity": on ? 1 : 0.85 });
      if (v === lo || v === hi || on) if (i === out.indexOf(v) || on) el(s, "text", { x: X(i) + 11, y: Y(v) - 8, "text-anchor": "middle", style: "fill:#fff;font-weight:700" }, Math.round(v / Q));
    });
    [0, 6, 12, 18, 23].forEach((i) => el(s, "text", { x: X(i) + 11, y: 296, "text-anchor": i ? "middle" : "start" }, i === 12 ? "Noon" : i ? `${i}:00` : "Midnight"));
    el(s, "text", { x: 350, y: 324, "text-anchor": "middle" }, "Hours from leaving to finished, by the hour you leave");
  };
  const mark = ++hours.job;
  const next = () => {
    if (mark !== hours.job) return;
    const i = out.length;
    out.push(plan(jobs, i * Q, used).end - i * Q);
    if (out.length < 24) return setTimeout(next, 0);
    draw();
    const lo = Math.min(...out), hi = Math.max(...out), a = out.indexOf(lo), b = out.indexOf(hi);
    $("leaveh").textContent = hi - lo < Q ? "For this trip, any hour is as good as another" : `Leaving at ${clock(b * Q)} instead of ${clock(a * Q)} adds ${long(hi - lo)}`;
    $("leavep").textContent = hi - lo < Q ? "The drive fits in one shift, so no night's rest gets in the way." : "The distance is the same. What changes is where the forced rests fall, and whether one lands just short of the finish.";
  };
  next();
}
hours.job = 0;

function show(quick) {
  const { route, jobs, km } = trip(), begin = +$("leave").value * Q, used = +$("used").value * Q;
  $("leavev").textContent = clock(begin);
  $("usedv").textContent = `${used / Q} of 70`;
  $("speedv").textContent = `${$("speed").value} km/h`;
  const legal = plan(jobs, begin, used), log = state.skip ? straight(jobs) : legal.log;
  const wheel = jobs.filter(([x]) => x === "drive").reduce((a, [, m]) => a + m, 0), found = check(log, begin, used);
  const end = begin + log.reduce((a, [, m]) => a + m, 0), done = Math.max(begin, end - 1);
  $("when").textContent = `${NAMES[Math.floor(done / DAY)] ?? `Day ${Math.floor(done / DAY) + 1}`}, ${clock(end) === "0:00" ? "midnight" : clock(end)}`;
  $("facts").textContent = `Unloaded and finished. ${Math.round(km).toLocaleString("en-CA")} km and ${long(wheel)} at the wheel, but ${long(end - begin)} door to door.`;
  $("logh").textContent = state.skip ? "The same trip with no rest breaks the law" : "The driver's log";
  $("skip").textContent = state.skip ? "Back to the legal plan" : "Try it without stopping to rest";
  $("skip").setAttribute("aria-pressed", state.skip);
  map(route);
  if (!state.skip) {
    const s = $("map"), g = s.querySelector("g");
    for (const r of rests(log, route, begin)) {
      const [x, y] = project(r.at), k = +g.getAttribute("transform").match(/scale\(([\d.]+)/)[1], [tx, ty] = g.getAttribute("transform").match(/translate\(([-\d.]+) ([-\d.]+)/).slice(1).map(Number);
      const c = el(s, "path", { d: `M${tx + x * k + 5} ${ty + y * k - 11}a11 11 0 1 0 6 15a9 9 0 0 1 -6 -15Z`, fill: "#ffcd38", stroke: "#005c3f", "stroke-width": 1.5 });
      el(c, "title", {}, `Rest ${long(r.m)}, near ${r.near[1]}`);
    }
  }
  days(log, begin, found);
  const list = $("bad");
  list.replaceChildren();
  for (const f of found) {
    const li = document.createElement("li");
    li.textContent = `From day ${Math.floor(f.from / DAY) + 1} at ${clock(f.from)}: ${SAY[f.rule]}.`;
    list.append(li);
  }
  const box = $("stops");
  box.replaceChildren();
  route.slice(1, -1).forEach((c) => {
    const b = document.createElement("button");
    b.textContent = `${c} ×`;
    b.setAttribute("aria-label", `Remove ${c}`);
    b.onclick = () => {
      state.stops = state.stops.filter((x) => x !== c);
      show();
    };
    box.append(b);
  });
  if (!quick) hours(jobs, used, begin / Q);
}

for (const c of roads.cities) for (const id of ["from", "to", "add"]) $(id).append(new Option(c, c));
$("from").value = state.from;
$("to").value = state.to;
$("from").onchange = $("to").onchange = (e) => {
  state[e.target.id] = e.target.value;
  state.stops = state.stops.filter((c) => c !== state.from && c !== state.to);
  show();
};
$("add").onchange = (e) => {
  const c = e.target.value;
  if (c && c !== state.from && c !== state.to && !state.stops.includes(c) && state.stops.length < 8) state.stops.push(c);
  e.target.value = "";
  show();
};
$("leave").oninput = $("used").oninput = $("speed").oninput = () => show(true);
$("leave").onchange = $("used").onchange = $("speed").onchange = () => show();
$("skip").onclick = () => {
  state.skip = !state.skip;
  show(true);
};
let narrow = innerWidth <= 900;
addEventListener("resize", () => {
  if (narrow !== innerWidth <= 900) {
    narrow = !narrow;
    show(true);
  }
});
show();
