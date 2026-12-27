// Whitespace Squeezer
//
// Reads the single /input/<id>.in file and writes /output/<id>.out with
// every run of blanks (space 0x20 / tab 0x09, nothing else) squeezed:
//   - a run between two other characters of a line becomes one space
//   - a run at the start or end of a line disappears entirely
//   - a line made only of blanks becomes an empty line
// Lines end at LF (0x0A) only, and LFs are preserved exactly, including
// whether the file ends with one. Every other byte passes through
// unchanged.
//
// The whole transform runs on the raw Buffer, byte by byte, in a single
// pass. That is safe for UTF-8 text because the bytes 0x09, 0x0A and 0x20
// can never occur inside a multibyte UTF-8 sequence (lead and continuation
// bytes are all >= 0xC2 / 0x80), so multibyte characters, NBSP, VT, FF,
// BOM and friends are simply "ordinary bytes" here and need no decoding.
// Skipping string decoding and regex work is also what keeps this fast
// on multi-megabyte inputs: one read, one scan, one write.

const fs = require('fs');

// The environment overrides exist only so the program can be exercised
// locally; in the real run the directories are exactly /input and /output.
const inputDir = process.env.INPUT_DIR || '/input';
const outputDir = process.env.OUTPUT_DIR || '/output';

// There is exactly one input file; find it by its .in suffix and keep the
// id so the output file can reuse it.
const entries = fs.readdirSync(inputDir);
let inputName = '';
for (let i = 0; i < entries.length; i++) {
  if (entries[i].endsWith('.in')) {
    inputName = entries[i];
    break;
  }
}
const id = inputName.slice(0, -3);

const data = fs.readFileSync(inputDir + '/' + inputName);
const length = data.length;

// The output can never be longer than the input (blank runs only shrink
// or vanish), so one exact-size allocation up front is enough and the
// final write is a single slice of it.
const out = Buffer.allocUnsafe(length);
let o = 0;

// State for the current line:
//   lineHasContent - an ordinary byte has already been emitted on it
//   pendingBlank   - a blank run was seen after that content; it turns
//                    into one space only if another ordinary byte follows
//                    on the same line, otherwise it is dropped.
// Blanks before any content are not even remembered: they are trimmed.
//
// The scan works in stretches rather than dispatching on every byte:
// a blank run is skipped by a tight loop that only tests for blanks,
// and a stretch of ordinary bytes is copied by a tight loop that only
// tests for the three special bytes. After a blank run the code falls
// straight through to whatever follows it instead of going back to the
// top of the loop, which keeps the per-word overhead down. (Measured
// against a plain per-byte state machine on ~8.7MB inputs of several
// shapes -- prose, long lines, blank-heavy, single-letter tokens --
// this shape was faster on every one of them.)
let lineHasContent = false;
let pendingBlank = false;
let i = 0;

while (i < length) {
  let b = data[i];

  if (b === 0x20 || b === 0x09) {
    // A run of spaces/tabs. Remember it only when it could still become
    // an inner separator; leading blanks are dropped on the spot. Then
    // skip the rest of the run in one tight loop and fall through with
    // the first non-blank byte already in hand.
    if (lineHasContent) pendingBlank = true;
    i++;
    while (i < length && (data[i] === 0x20 || data[i] === 0x09)) i++;
    if (i >= length) break;
    b = data[i];
  }

  if (b === 0x0a) {
    // End of line: any pending run was trailing blanks, so it vanishes.
    // The LF itself is always emitted, exactly as it appeared.
    pendingBlank = false;
    lineHasContent = false;
    out[o++] = 0x0a;
    i++;
    continue;
  }

  // An ordinary byte starting a stretch of ordinary bytes. If a blank
  // run preceded it on a line that already has content, that whole run
  // collapses to a single space first.
  if (pendingBlank) {
    out[o++] = 0x20;
    pendingBlank = false;
  }
  lineHasContent = true;
  out[o++] = b;
  i++;

  // Copy the rest of the stretch until the next blank or LF.
  while (i < length) {
    const c = data[i];
    if (c === 0x20 || c === 0x09 || c === 0x0a) break;
    out[o++] = c;
    i++;
  }
}

// A pending blank at end of file is trailing blanks on the last line and
// is dropped simply by never emitting it.

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputDir + '/' + id + '.out', out.subarray(0, o));
