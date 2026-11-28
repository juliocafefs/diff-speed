// diff-speed: a fast drop-in replacement for makefun-diff 1.0.0.
//
// run(input) returns makefun-diff 1.0.0's exact patch for every input — the same
// algorithm (trim the common line prefix, then the common line suffix of what
// remains; between them Myers's greedy search from the first lines: on each
// diagonal the path reaching furthest into the old text wins, a deletion beats
// an insertion that reaches the same point, no edge diagonal is pruned, every
// snake is followed as far as it goes, and the first path reaching both ends is
// the script) — engineered to run it much faster:
//
//   - lines are interned to integer ids through one Map (a bare final line keys
//     as its part plus '\n', a key no newline-terminated line can have, so the
//     two never compare equal — exactly the reference's line equality);
//   - the search runs on small Int32Array V rows whose DEAD guard cells make
//     edge diagonals read as invalid sources without index branches, and every
//     row is kept so the backtrack re-derives the reference's own choices;
//   - the patch is serialised with the reference's hunk grouping, reusing each
//     line's written form (with the '%' marker line for a bare final line).

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0, DELETE = 1, INSERT = 2;
const DEAD = -2;

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const partsA = input.old.split('\n');
  const partsB = input.new.split('\n');
  let n = partsA.length, m = partsB.length;
  let bareA = false, bareB = false;
  if (partsA[n - 1] === '') n -= 1; else bareA = true;
  if (partsB[m - 1] === '') m -= 1; else bareB = true;

  // Intern lines to ids. A bare final line keys as part + '\n' — impossible for a
  // newline-terminated line, whose part never contains '\n' — so the two never match.
  const map = new Map();
  const idsA = new Int32Array(n), idsB = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const key = (bareA && i === n - 1) ? partsA[i] + '\n' : partsA[i];
    let id = map.get(key);
    if (id === undefined) { id = map.size; map.set(key, id); }
    idsA[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const key = (bareB && i === m - 1) ? partsB[i] + '\n' : partsB[i];
    let id = map.get(key);
    if (id === undefined) { id = map.size; map.set(key, id); }
    idsB[i] = id;
  }

  let prefix = 0;
  const pLim = n < m ? n : m;
  while (prefix < pLim && idsA[prefix] === idsB[prefix]) prefix++;
  let suffix = 0;
  const sLim = Math.min(n - prefix, m - prefix);
  while (suffix < sLim && idsA[n - 1 - suffix] === idsB[m - 1 - suffix]) suffix++;

  const N = n - prefix - suffix, M = m - prefix - suffix;
  const a = new Int32Array(N + 1), b = new Int32Array(M + 1);
  a.set(idsA.subarray(prefix, prefix + N)); a[N] = 2000000000;
  b.set(idsB.subarray(prefix, prefix + M)); b[M] = 2000000001;

  // Forward search. Row d is an Int32Array(d + 4): entry for k = -d..d (step 2) at
  // index 1 + (k + d) / 2; DEAD guards at index 0 and d + 2 make edge diagonals
  // read as invalid sources without index branches.
  const rows = [];
  let prev = new Int32Array(4);
  prev[0] = DEAD; prev[2] = DEAD; prev[3] = DEAD;
  {
    let x = -1, y = -1;
    while (a[x + 1] === b[y + 1]) { x++; y++; }
    prev[1] = x;
    rows.push(prev);
    var doneD = (x + 1 >= N && y + 1 >= M) ? 0 : -1;
    var doneK = 0;
  }
  for (let d = 1; doneD < 0; d++) {
    const cur = new Int32Array(d + 4);
    cur[0] = DEAD; cur[d + 2] = DEAD; cur[d + 3] = DEAD;
    let found = false;
    for (let j = 0; j <= d; j++) {
      const k = -d + 2 * j;
      const vd = prev[j], vi = prev[j + 1];
      let xDel = DEAD, xIns = DEAD;
      if (vd >= -1 && vd + 1 < N) xDel = vd + 1;
      if (vi >= -1 && vi - k < M) xIns = vi;
      let xx;
      if (xDel === DEAD) { if (xIns === DEAD) { cur[j + 1] = DEAD; continue; } xx = xIns; }
      else if (xIns === DEAD || xDel >= xIns) xx = xDel;
      else xx = xIns;
      let yy = xx - k;
      while (a[xx + 1] === b[yy + 1]) { xx++; yy++; }
      cur[j + 1] = xx;
      if (xx + 1 >= N && yy + 1 >= M) { doneD = d; doneK = k; found = true; break; }
    }
    rows.push(cur);
    prev = cur;
    if (found) break;
  }
  const D = doneD, K = doneK;

  // Backtrack, re-deriving the reference's choice at each step from the stored rows.
  const segKind = [], segCount = [];
  {
    let bx = rows[D][1 + ((K + D) >> 1)];
    let bk = K;
    for (let d = D; d >= 1; d--) {
      const prow = rows[d - 1];
      const j = (bk + d) >> 1;
      const vd = prow[j], vi = prow[j + 1];
      let xDel = DEAD, xIns = DEAD;
      if (vd >= -1 && vd + 1 < N) xDel = vd + 1;
      if (vi >= -1 && vi - bk < M) xIns = vi;
      if (xDel !== DEAD && (xIns === DEAD || xDel >= xIns)) {
        segKind.push(KEEP); segCount.push(bx - xDel);
        segKind.push(DELETE); segCount.push(1);
        bx = vd; bk -= 1;
      } else {
        segKind.push(KEEP); segCount.push(bx - xIns);
        segKind.push(INSERT); segCount.push(1);
        bx = vi; bk += 1;
      }
    }
    segKind.push(KEEP); segCount.push(bx + 1);
  }
  const runs = [];
  const pushRun = (kind, count) => {
    if (count === 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  for (let i = segKind.length - 1; i >= 0; i--) pushRun(segKind[i], segCount[i]);
  if (suffix > 0) pushRun(KEEP, suffix);

  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  const wA = new Array(n);
  for (let i = 0; i < n; i++) wA[i] = partsA[i] + '\n';
  if (bareA) wA[n - 1] = partsA[n - 1] + '\n%\n';
  const wB = new Array(m);
  for (let i = 0; i < m; i++) wB[i] = partsB[i] + '\n';
  if (bareB) wB[m - 1] = partsB[m - 1] + '\n%\n';

  const out = [''];
  let hunks = 0;
  let idx = 0;
  while (idx < changes.length) {
    let end = idx;
    while (end + 1 < changes.length) {
      const prevC = changes[end];
      const nextC = changes[end + 1];
      if (nextC.o - (prevC.o + prevC.dels) <= 2 * CONTEXT) end++;
      else break;
    }
    const first = changes[idx];
    const last = changes[end];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = idx; ci <= end; ci++) {
      const c = changes[ci];
      for (; at < c.o; at++) out.push('=' + wA[at]);
      for (let i2 = 0; i2 < c.dels; i2++) out.push('-' + wA[c.o + i2]);
      for (let i2 = 0; i2 < c.ins; i2++) out.push('+' + wB[c.p + i2]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push('=' + wA[at]);
    hunks++;
    idx = end + 1;
  }
  out[0] = `${FORMAT} old=${n} new=${m} hunks=${hunks} deleted=${deleted} inserted=${inserted}\n`;
  return out.join('');
}
