// Fast drop-in for makefun-diff 1.0.0.
//
// Returns exactly the patch makefun-diff 1.0.0 returns for { old, new }: the
// same lines, the same edit script (common prefix, then common suffix, then
// Myers's greedy search with the deletion preferred on a tie, no edge-diagonal
// pruning, every equal run followed to its end), and the same patch text
// (header, hunks with 3 lines of context, deletions before insertions in each
// change run, "%" after a line with no trailing newline).
//
// Speed comes from three things. (1) The search compares lines as split, with
// no per-line hashing: a bare last line (no "\n") is marked with a "\0" suffix
// in the comparison copy only, so string equality is exactly line equality
// (the generator's lines never contain NUL) while the search itself never
// compares lines except in its short equal-runs, and those are rare.
// (2) The Myers V-table is kept as packed rows — row d holds its d+1
// diagonals in a Uint16Array (the stored value is s = x+1, one past the old
// lines consumed, so a whole row is d+1 small ints and the snake step is a
// single increment) — in a preallocated array, so the forward pass allocates
// one small row per d and nothing per (d, k) pair, and the backtrack reads
// the same rows. (3) The two edge diagonals of each row are handled outside
// the inner loop, so it has no validity branches, only the two end-of-text
// guards. No per-case state is kept: each run(input) builds its own tables.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Count the lines of a text the way makefun-diff does. */
function countLines(text) {
  let n = 0;
  let i = -1;
  while ((i = text.indexOf('\n', i + 1)) !== -1) n++;
  if (text.length > 0 && text.charCodeAt(text.length - 1) !== 10) n++;
  return n;
}

/**
 * Split a text into lines. Returns the parts (the text split on "\n", the
 * trailing empty piece dropped when the text ends in one) for patch output,
 * the line count, the bare flag (last line has no "\n"), and a comparison
 * copy in which a bare last line carries a "\0" suffix, so that comparing
 * comparison lines is exactly comparing makefun-diff lines (newline presence
 * included) while every other line compares as its plain text.
 */
function tokenize(text) {
  const parts = text.split('\n');
  let n = parts.length;
  let bare = false;
  if (parts[n - 1] === '') n--;
  else if (text.length > 0) bare = true;
  const cmp = parts.slice(0, n);
  if (bare && n > 0) cmp[n - 1] = parts[n - 1] + '\0';
  return { parts, n, bare, cmp };
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    const n = countLines(oldText);
    return `makefun-diff/1 old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  const A = tokenize(oldText);
  const B = tokenize(newText);
  const a = A.cmp;
  const b = B.cmp;
  const n = A.n;
  const m = B.n;

  // Common prefix, then common suffix of what is left.
  let prefix = 0;
  const minNM = n < m ? n : m;
  while (prefix < minNM && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);
  const n2 = aMid.length;
  const m2 = bMid.length;

  // ---- Myers forward pass, storing every packed row for the backtrack ----
  // Row d is rows[d], length d+1, index t = (k+d)/2 for diagonal k; the
  // value stored is s = x+1 (old lines consumed plus one), so s = 0 means
  // none consumed. A diagonal with no path stores DEAD. Uint16 holds every
  // s while both texts stay under 65535 lines; longer texts fall back to
  // Int32 rows with the same arithmetic.
  const small = n2 <= 65534 && m2 <= 65534;
  const RowArray = small ? Uint16Array : Int32Array;
  const DEAD = small ? 0xffff : -1000000000;
  const maxD = n2 + m2;
  const rows = new Array(maxD + 1);
  let prev = new RowArray(1);
  // d = 0: the snake from s = 0 on diagonal 0 (k = 0, so b's index is s).
  let s = 0;
  while (s < n2 && s < m2 && aMid[s] === bMid[s]) s++;
  prev[0] = s;
  rows[0] = prev;
  let D = 0;
  let found = s >= n2 && s >= m2;
  for (let d = 1; !found && d <= maxD; d++) {
    const cur = new RowArray(d + 1);
    // t = 0 (k = -d): only the insertion from the previous row's t = 0.
    let k = -d;
    let sP = prev[0];
    let ss;
    if (sP !== DEAD && sP - 1 - k < m2) {
      ss = sP;
      while (ss < n2 && ss - k < m2 && aMid[ss] === bMid[ss - k]) ss++;
      cur[0] = ss;
      if (ss >= n2 && ss - k >= m2) {
        D = d;
        found = true;
      }
    } else {
      cur[0] = DEAD;
    }
    // Middle diagonals t = 1 .. d-1: the deletion comes from the previous
    // row's t-1, the insertion from its t.
    let rM = 0;
    let rP = 1;
    for (let t = 1; !found && t <= d - 1; t++, rM++, rP++) {
      k = 2 * t - d;
      const sM = prev[rM];
      sP = prev[rP];
      const canR = sM !== DEAD && sM < n2;
      const canA = sP !== DEAD && sP - 1 - k < m2;
      if (!canR && !canA) {
        cur[t] = DEAD;
        continue;
      }
      // Deletion wins ties (byDeletion >= byInsertion), as makefun-diff does:
      // byDeletion is sM, byInsertion is sP - 1.
      let ss;
      if (!canR) ss = sP;
      else if (!canA) ss = sM + 1;
      else ss = sM >= sP - 1 ? sM + 1 : sP;
      while (ss < n2 && ss - k < m2 && aMid[ss] === bMid[ss - k]) ss++;
      cur[t] = ss;
      if (ss >= n2 && ss - k >= m2) {
        D = d;
        found = true;
      }
    }
    // t = d (k = d): only the deletion from the previous row's t = d-1.
    if (!found) {
      k = d;
      const sM = prev[d - 1];
      if (sM !== DEAD && sM < n2) {
        ss = sM + 1;
        while (ss < n2 && ss - k < m2 && aMid[ss] === bMid[ss - k]) ss++;
        cur[d] = ss;
        if (ss >= n2 && ss - k >= m2) {
          D = d;
          found = true;
        }
      } else {
        cur[d] = DEAD;
      }
    }
    rows[d] = cur;
    prev = cur;
  }
  if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');

  // ---- Backtrack: collect runs in reverse, then read them forwards ----
  const bkKind = [];
  const bkCount = [];
  let k = n2 - m2;
  for (let d = D; d >= 1; d--) {
    const t = (k + d) >> 1;
    const row = rows[d];
    const prow = rows[d - 1];
    const sv = row[t];
    const sM = t > 0 ? prow[t - 1] : DEAD;
    const sP = t < d ? prow[t] : DEAD;
    const canR = sM !== DEAD && sM < n2;
    const canA = sP !== DEAD && sP - 1 - k < m2;
    let sStep;
    let op;
    if (canR && (!canA || sM >= sP - 1)) {
      sStep = sM + 1;
      op = DEL;
      k = k - 1;
    } else {
      sStep = sP;
      op = INS;
      k = k + 1;
    }
    bkKind.push(KEEP);
    bkCount.push(sv - sStep);
    bkKind.push(op);
    bkCount.push(1);
  }
  bkKind.push(KEEP);
  bkCount.push(rows[0][0]);

  // ---- Runs over the whole texts, merging neighbours of a kind ----
  const rKind = [];
  const rCount = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const L = rKind.length;
    if (L > 0 && rKind[L - 1] === kind) rCount[L - 1] += count;
    else {
      rKind.push(kind);
      rCount.push(count);
    }
  };
  pushRun(KEEP, prefix);
  for (let i = bkKind.length - 1; i >= 0; i--) pushRun(bkKind[i], bkCount[i]);
  pushRun(KEEP, suffix);

  // ---- Change runs, hunks, patch ----
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < rKind.length; i++) {
    const kind = rKind[i];
    const cnt = rCount[i];
    if (kind === KEEP) {
      o += cnt;
      p += cnt;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += cnt;
      o += cnt;
      deleted += cnt;
    } else {
      c.ins += cnt;
      p += cnt;
      inserted += cnt;
    }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prevC = h !== undefined ? h[h.length - 1] : undefined;
    if (prevC !== undefined && c.o - (prevC.o + prevC.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const partsA = A.parts;
  const partsB = B.parts;
  const bareA = A.bare;
  const bareB = B.bare;
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) {
        out.push(bareA && at === n - 1 ? `=${partsA[at]}\n%\n` : `=${partsA[at]}\n`);
      }
      for (let i = 0; i < c.dels; i++) {
        const t = c.o + i;
        out.push(bareA && t === n - 1 ? `-${partsA[t]}\n%\n` : `-${partsA[t]}\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const t = c.p + i;
        out.push(bareB && t === m - 1 ? `+${partsB[t]}\n%\n` : `+${partsB[t]}\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push(bareA && at === n - 1 ? `=${partsA[at]}\n%\n` : `=${partsA[at]}\n`);
    }
  }
  return out.join('');
}
