// Canada's driving-hour rules south of 60 degrees north (SOR/2005-313), counted in quarter hours.
// A log is a list of [status, quarters]. Statuses: "off", "drive", "work" (on duty but not driving).
export const Q = 4;
export const DAY = 24 * Q;
export const RULES = {
  dayDrive: 13 * Q, dayDuty: 14 * Q, // sections 12(1) and 12(2)
  shiftDrive: 13 * Q, shiftDuty: 14 * Q, shiftLength: 16 * Q, rest: 8 * Q, // section 13
  dayOff: 10 * Q, // section 14
  cycle: 70 * Q, cycleDays: 7, reset: 36 * Q, // cycle 1: sections 26 and 28
};

// Everything the rules need to remember about a driver at one moment. A trip starts after a normal
// night: 10 hours off duty.
export function driver(start, used = 0) {
  return { t: start, off: 10 * Q, shiftDrive: 0, shiftDuty: 0, shiftStart: null, dayDrive: 0, dayDuty: 0, cycle: used };
}
export function step(s, status) {
  const n = { ...s };
  if (n.t % DAY === 0 && s.t !== s.begun) n.dayDrive = n.dayDuty = 0;
  if (status === "off") {
    n.off = s.off + 1;
    if (n.off >= RULES.rest) [n.shiftDrive, n.shiftDuty, n.shiftStart] = [0, 0, null];
    if (n.off >= RULES.reset) n.cycle = 0;
  } else {
    if (n.shiftStart === null) n.shiftStart = n.t;
    n.off = 0;
    n.shiftDuty++;
    n.dayDuty++;
    n.cycle++;
    if (status === "drive") {
      n.shiftDrive++;
      n.dayDrive++;
    }
  }
  n.t++;
  return n;
}
// Why a driver may not do the next quarter hour. An empty list means it is allowed.
export function blocks(s, status) {
  if (status === "off") return [];
  const fresh = s.t % DAY === 0, dayDrive = fresh ? 0 : s.dayDrive, dayDuty = fresh ? 0 : s.dayDuty, why = [];
  // More than 14 hours of work in a day leaves less than 10 hours off, whatever kind of work it is.
  if (dayDuty >= DAY - RULES.dayOff) why.push("day off");
  if (status !== "drive") return why;
  if (dayDrive >= RULES.dayDrive) why.push("day drive");
  if (s.shiftDrive >= RULES.shiftDrive) why.push("shift drive");
  if (s.shiftDuty >= RULES.shiftDuty) why.push("shift duty");
  if (s.shiftStart !== null && s.t - s.shiftStart >= RULES.shiftLength) why.push("shift length");
  if (s.cycle >= RULES.cycle) why.push("cycle");
  return why;
}
export const SAY = {
  "day drive": "more than 13 hours of driving in one day",
  "day off": "less than 10 hours off duty in one day",
  "shift drive": "more than 13 hours of driving without 8 hours off in a row",
  "shift duty": "driving after 14 hours of work without 8 hours off in a row",
  "shift length": "driving more than 16 hours after the shift began",
  cycle: "driving after 70 hours of work in 7 days",
};

// Go through a finished log and mark every quarter hour that breaks a rule.
export function check(log, start, used = 0) {
  let s = driver(start, used);
  const found = [];
  for (const [status, n] of log)
    for (let i = 0; i < n; i++) {
      for (const rule of blocks(s, status)) {
        const last = found.findLast((f) => f.rule === rule);
        if (last && last.to === s.t) last.to++;
        else found.push({ rule, from: s.t, to: s.t + 1 });
      }
      s = step(s, status);
    }
  return found;
}

const push = (log, status, n) => (log.at(-1)?.[0] === status ? [...log.slice(0, -1), [status, log.at(-1)[1] + n]] : [...log, [status, n]]);

// The earliest legal finish for a fixed list of jobs, e.g. [["work", 4], ["drive", 37], ["work", 4]].
// Driving on until a rule says stop is usually best, but not always. So every stretch also tries
// ending early, an hour at a time, and each stop tries a short wait, a night's rest or a full reset.
export function plan(jobs, start, used = 0) {
  let best = null;
  const total = jobs.reduce((a, j) => a + j[1], 0);
  const seen = new Map();
  const go = (s, job, left, log, done) => {
    // Work until told to stop, remembering each hour as a place to stop early.
    const stops = [];
    let first = true;
    for (;;) {
      if (job === jobs.length) {
        if (!best || s.t < best.end) best = { log, end: s.t };
        return;
      }
      const why = blocks(s, jobs[job][0]);
      if (why.length) break;
      if ((!first || (!done && used + total > RULES.cycle)) && s.shiftDuty % Q === 0) stops.push([s, job, left, log, done]);
      first = false;
      s = step(s, jobs[job][0]);
      log = push(log, jobs[job][0], 1);
      done++;
      if (--left === 0 && ++job < jobs.length) left = jobs[job][1];
    }
    stops.push([s, job, left, log, done]);
    for (const [s0, j0, l0, g0, d0] of stops.reverse()) {
      const midnight = DAY - (s0.t % DAY), waits = [RULES.rest];
      if (midnight < RULES.rest) waits.push(midnight); // a short break, just until the day's count starts again
      if (s0.cycle + total - d0 > RULES.cycle) waits.push(RULES.reset); // clear the week
      for (const wait of waits) {
        let r = s0, rest = 0;
        while ((wait === RULES.reset ? r.off < wait : rest < wait) || (blocks(r, jobs[j0][0]).length && rest < RULES.reset + DAY)) {
          r = step(r, "off");
          rest++;
        }
        if (best && r.t + (total - d0) >= best.end) continue;
        const day = r.t % DAY === 0, begun = r.shiftStart === null ? "" : r.t - r.shiftStart;
        const key = [d0, day ? 0 : r.dayDrive, day ? 0 : r.dayDuty, r.cycle, r.shiftDrive, r.shiftDuty, begun].join();
        if (seen.has(key) && seen.get(key) <= r.t) continue;
        seen.set(key, r.t);
        go(r, j0, l0, push(g0, "off", rest), d0);
      }
    }
  };
  if (total) go(driver(start, used), 0, jobs[0][1], [], 0);
  return best ?? { log: [], end: start };
}

// What would happen if the driver ignored every rule and never slept.
export const straight = (jobs) => jobs.reduce((log, [status, n]) => push(log, status, n), []);
