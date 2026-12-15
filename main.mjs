// Fastest Nested JSON Flattener to Dotted CSV.
// Reads the sole /input/<id>.in (a JSON array of objects), flattens nested
// plain objects into dotted columns, and writes /output/<id>.out as CSV:
// columns sorted in JavaScript's default string order, LF line ends,
// fields quoted only when they hold a comma, quote, LF or CR.
//
// Speed notes (least CPU wins among entries passing every hidden case):
// one JSON.parse, one walk per row into a null-prototype column registry
// (so "__proto__"/"constructor" keys are ordinary names), cells escaped
// once while walking, and sparse rows emitted by sorted-position gaps
// instead of materialising hundreds of empty cells per row.

import { readFileSync, writeFileSync, readdirSync, chmodSync } from 'node:fs';

// CSV-escape one field: quote exactly when needed, doubling inner quotes.
// indexOf checks beat a regex here: most fields need no quoting and the
// first check (comma) is the one that most often triggers.
function esc(s) {
  return (s.indexOf(',') < 0 && s.indexOf('"') < 0 &&
          s.indexOf('\n') < 0 && s.indexOf('\r') < 0)
    ? s
    : '"' + s.replaceAll('"', '""') + '"';
}

let inPath = process.argv[2];
let outPath = process.argv[3];
if (!inPath) {
  const name = readdirSync('/input')[0];
  inPath = '/input/' + name;
  outPath = '/output/' + name.slice(0, -3) + '.out';
}

const rows = JSON.parse(readFileSync(inPath, 'utf8'));

// Column registry: name -> first-seen index. Each row becomes a flat
// [columnIndex, escapedCell, ...] pair list, so the output pass needs no
// further hash lookups per cell.
const colIndex = Object.create(null);
const colNames = [];
const flatRows = new Array(rows.length);

function walk(obj, prefix, pairs) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const v = obj[key];
    const name = prefix + key;
    let cell;
    if (v !== null && typeof v === 'object') {
      if (!Array.isArray(v)) {
        walk(v, name + '.', pairs);
        continue;
      }
      cell = esc(JSON.stringify(v));
    } else if (typeof v === 'string') {
      cell = esc(v);
    } else if (v === null) {
      cell = '';
    } else if (typeof v === 'boolean') {
      cell = v ? 'true' : 'false';
    } else {
      // Numbers: String() matches JSON.stringify() for every finite value.
      cell = String(v);
    }
    let idx = colIndex[name];
    if (idx === undefined) {
      idx = colNames.length;
      colIndex[name] = idx;
      colNames.push(name);
    }
    pairs.push(idx, cell);
  }
}

for (let i = 0; i < rows.length; i++) {
  const pairs = [];
  walk(rows[i], '', pairs);
  flatRows[i] = pairs;
}

// Sort column names in default (UTF-16 code unit) order and build the
// first-seen index -> sorted position remap.
colNames.sort();
const nCols = colNames.length;
const remap = new Array(nCols);
const header = new Array(nCols);
for (let j = 0; j < nCols; j++) {
  const name = colNames[j];
  remap[colIndex[name]] = j;
  header[j] = esc(name);
}

let out = header.join(',') + '\n';
for (let i = 0; i < rows.length; i++) {
  const pairs = flatRows[i];
  const m = pairs.length / 2;
  if (nCols > m * 3) {
    // Sparse row: sort its cells by column position and emit the empty
    // columns as runs of commas. Small rows insertion-sort in place on
    // the flat pair list; larger ones use the native sort on entries.
    let line = '';
    let prev = -1;
    if (m <= 40) {
      for (let p = 0; p < pairs.length; p += 2) pairs[p] = remap[pairs[p]];
      for (let a = 1; a < m; a++) {
        const pos = pairs[2 * a];
        const cell = pairs[2 * a + 1];
        let b = a - 1;
        while (b >= 0 && pairs[2 * b] > pos) {
          pairs[2 * b + 2] = pairs[2 * b];
          pairs[2 * b + 3] = pairs[2 * b + 1];
          b--;
        }
        pairs[2 * b + 2] = pos;
        pairs[2 * b + 3] = cell;
      }
      for (let e = 0; e < m; e++) {
        const pos = pairs[2 * e];
        line += ','.repeat(prev < 0 ? pos : pos - prev) + pairs[2 * e + 1];
        prev = pos;
      }
    } else {
      const entries = new Array(m);
      for (let p = 0, e = 0; p < pairs.length; p += 2, e++) {
        entries[e] = [remap[pairs[p]], pairs[p + 1]];
      }
      entries.sort((a, b) => a[0] - b[0]);
      for (let e = 0; e < m; e++) {
        const pos = entries[e][0];
        line += ','.repeat(prev < 0 ? pos : pos - prev) + entries[e][1];
        prev = pos;
      }
    }
    if (nCols > 0) line += ','.repeat(m === 0 ? nCols - 1 : nCols - 1 - prev);
    out += line + '\n';
  } else {
    // Dense row: place cells into a holey array (join renders holes as
    // empty fields) and let the native join build the line.
    const cells = new Array(nCols);
    for (let p = 0; p < pairs.length; p += 2) {
      cells[remap[pairs[p]]] = pairs[p + 1];
    }
    out += cells.join(',') + '\n';
  }
}

writeFileSync(outPath, out, { mode: 0o644 });
chmodSync(outPath, 0o644);
