import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { check, DAY, plan, Q, straight } from "../dispatch/page/hours.js";
import { network } from "../dispatch/page/roads.js";

const data = JSON.parse(readFileSync(new URL("../dispatch/network.json", import.meta.url)));
const roads = network(data);
const h = (x) => x * Q;
const rules = (log, start, used) => [...new Set(check(log, start, used).map((v) => v.rule))].sort();
const seeded = (a) => () => ((a = (a * 48271) % 2147483647) / 2147483647);

test("each rule allows its limit and not a quarter hour more", () => {
  const start = h(1);
  assert.deepEqual(rules([["drive", h(13)]], start), []);
  assert.deepEqual(rules([["drive", h(13) + 1]], start), ["day drive", "shift drive"]);
  assert.deepEqual(rules([["work", h(2)], ["drive", h(12)]], start), []);
  assert.deepEqual(rules([["work", h(2)], ["drive", h(12) + 1]], start), ["day off", "shift duty"]);
  assert.deepEqual(rules([["drive", h(5)], ["off", h(6)], ["drive", h(5)]], start), []);
  assert.deepEqual(rules([["drive", h(5)], ["off", h(6)], ["drive", h(5) + 1]], start), ["shift length"]);
  // Work that is not driving may run past the 16th hour.
  assert.deepEqual(rules([["drive", h(5)], ["off", h(6)], ["drive", h(5)], ["work", h(2)]], start), []);
});

test("a rest only counts from 8 hours in a row", () => {
  const night = h(12);
  assert.deepEqual(rules([["drive", h(10)], ["off", h(8) - 1], ["drive", h(4)]], night), ["shift drive", "shift length"]);
  assert.deepEqual(rules([["drive", h(10)], ["off", h(8)], ["drive", h(4)]], night), []);
});

test("resting 8 hours does not refill the calendar day", () => {
  // 02:00 to 15:00, sleep to 23:00: a legal shift, but the day already holds 13 hours of driving.
  const log = [["drive", h(13)], ["off", h(8)], ["drive", h(2)]];
  assert.deepEqual(check(log, h(2)), [{ rule: "day drive", from: h(23), to: DAY }]);
});

test("the week runs out at 70 hours and 36 hours off clears it", () => {
  assert.deepEqual(rules([["drive", h(5)]], h(6), h(65)), []);
  assert.deepEqual(rules([["drive", h(5) + 1]], h(6), h(65)), ["cycle"]);
  assert.deepEqual(rules([["drive", h(5)], ["off", h(36)], ["drive", h(10)]], h(6), h(65)), []);
});

// A second opinion that shares no code with the planner. It walks forward an hour at a time through
// every situation a driver could be in and looks for any trip that finishes before `limit`.
function quicker(work, start, used, limit) {
  const jobs = work.flatMap(([s, n]) => Array(n / 4).fill(s === "drive" ? 1 : 0));
  let layer = [{ p: 0, off: 10, sd: 0, so: 0, begun: -1, dd: 0, dw: 0, c: used / 4 }];
  for (let t = start / 4; ; t++) {
    const next = new Map();
    for (let s of layer) {
      if (s.p === jobs.length) return t * 4;
      if (t + jobs.length - s.p >= limit / 4) continue; // even without another break it cannot win
      if (t % 24 === 0) s = { ...s, dd: 0, dw: 0 };
      const off = s.off + 1, rested = off >= 8, driving = jobs[s.p], begun = s.begun < 0 ? t : s.begun;
      const options = [{ p: s.p, off: Math.min(off, 36), sd: rested ? 0 : s.sd, so: rested ? 0 : s.so, begun: rested ? -1 : s.begun, dd: s.dd, dw: s.dw, c: off >= 36 ? 0 : s.c }];
      if (s.dw < 14 && (!driving || (s.dd < 13 && s.sd < 13 && s.so < 14 && t - begun < 16 && s.c < 70)))
        options.push({ p: s.p + 1, off: 0, sd: s.sd + driving, so: s.so + 1, begun, dd: s.dd + driving, dw: s.dw + 1, c: s.c + 1 });
      for (const o of options) next.set([o.p, o.off, o.sd, o.so, o.begun, o.dd, o.dw, o.c].join(), o);
    }
    if (!next.size) return null;
    layer = [...next.values()];
  }
}

test("the planner's trips are legal, and an exhaustive search finds nothing quicker", () => {
  const random = seeded(11), slower = [];
  for (let i = 0; i < 150; i++) {
    const drive = 1 + Math.floor(random() * 34), split = Math.floor(random() * drive);
    const jobs = [["work", 4], ["drive", split * 4], ["work", 4], ["drive", (drive - split) * 4], ["work", 4]].filter((j) => j[1]);
    const start = 4 * Math.floor(random() * 24), used = i % 3 ? 0 : 4 * Math.floor(random() * 70);
    const mine = plan(jobs, start, used);
    assert.deepEqual(check(mine.log, start, used), []);
    assert.equal(mine.log.filter(([s]) => s !== "off").reduce((a, [, n]) => a + n, 0), jobs.reduce((a, j) => a + j[1], 0));
    const better = quicker(jobs, start, used, mine.end);
    if (better) slower.push([JSON.stringify(jobs), start / 4, used / 4, mine.end / 4, better / 4]);
  }
  assert.deepEqual(slower, []);
});

test("driving straight through is caught", () => {
  const found = check(straight([["work", 4], ["drive", h(30)]]), h(6));
  assert.ok(found.length >= 4);
});

test("highway distances agree with well-known ones", () => {
  // Distances printed on official highway maps and signs, to the nearest 5 km.
  for (const [a, b, km] of [["Calgary", "Edmonton", 300], ["Calgary", "Vancouver", 970], ["Calgary", "Winnipeg", 1325], ["Regina", "Winnipeg", 575], ["Toronto", "Montréal", 540], ["Edmonton", "Saskatoon", 525]])
    assert.ok(Math.abs(roads.km(a, b) / km - 1) < 0.05, `${a} to ${b}: ${roads.km(a, b)}`);
  for (const a of roads.cities) for (const b of roads.cities) assert.ok(Math.abs(roads.km(a, b) - roads.km(b, a)) < 1e-6);
});

test("the stop order is the shortest of all orders", () => {
  const all = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => all(list.filter((_, j) => j !== i)).map((r) => [x, ...r])));
  const length = (r) => r.slice(1).reduce((d, c, i) => d + roads.km(r[i], c), 0), random = seeded(5);
  for (let i = 0; i < 25; i++) {
    const pick = [...roads.cities].sort(() => random() - 0.5).slice(0, 7);
    const [start, end, ...stops] = pick;
    const best = Math.min(...all(stops).map((s) => length([start, ...s, end])));
    assert.ok(Math.abs(length(roads.order(start, stops, end)) - best) < 1e-6);
  }
});
