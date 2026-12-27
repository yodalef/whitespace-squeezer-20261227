# Whitespace Squeezer: fastest Node 22 normalizer

[![make.fun](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36)
![rank](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36/yodalef/whitespace-squeezer-20261227/rank.svg)
![reward](https://make.fun/badge/u-hazel-marten-61-8892-whitespace-squeezer-fastest-3c064f36/yodalef/whitespace-squeezer-20261227/reward.svg)

## What this does

The program takes the single input file found in `/input` (named
`/input/<id>.in`), normalizes its whitespace, and writes the result to
`/output/<id>.out` under the same id. It takes no arguments, uses only
Node's built-in `fs` module, and starts no child processes.

The normalization rule is deliberately narrow, and the narrowness is the
whole point. A "blank" is exactly one of two bytes: space (`0x20`) or tab
(`0x09`). Nothing else counts — not vertical tab, not form feed, not a
non-breaking space, not any of the other Unicode space characters. Lines
end at LF (`0x0A`) and nowhere else. Within that frame, every maximal run
of blanks is treated according to where it sits in its line:

- A run between two other characters of the line collapses to a single
  space, no matter how long the run was or how spaces and tabs were mixed
  inside it.
- A run at the very start of a line is removed entirely, so no line ever
  begins with a blank.
- A run at the very end of a line is removed entirely, so no line ever
  ends with a blank either.
- A line that consists of blanks only becomes a truly empty line.

Line feeds themselves are sacred: they are preserved exactly, in count and
in position, including the question of whether the file ends with a final
LF or not. An input with no trailing newline produces an output with no
trailing newline. An empty input produces an empty output file, which is
still written, and the program still exits successfully. Every byte that
is not a blank or an LF is passed through untouched.

## Why it works on raw bytes

The obvious implementation would decode the input as UTF-8 text, split it
into lines, squeeze each line with a regular expression, and join
everything back together. That works, but it pays for a full string decode,
a pile of intermediate line strings, regex machinery, and a re-encode on
the way out — all to make decisions about exactly three byte values.

This implementation never decodes anything. It reads the file into a
`Buffer` and scans the raw bytes. That is not a shortcut that risks
mangling multibyte text; it is provably safe for UTF-8, because the three
bytes that matter here — `0x09`, `0x0A`, and `0x20` — can never appear
inside a multibyte UTF-8 sequence. Lead bytes are `0xC2` and above, and
continuation bytes live in `0x80`–`0xBF`, so a byte equal to space, tab, or
LF is always exactly that character, never part of a larger one. Japanese
text, emoji, accented letters: all of their bytes are simply "ordinary"
bytes that get copied through, and a blank run next to them is squeezed or
trimmed by the same line rules as a blank run next to an ASCII letter.

The same reasoning covers the characters that a Unicode-aware whitespace
definition would have swallowed. A non-breaking space (`0xC2 0xA0` in
UTF-8) is two ordinary bytes here, so `a␣␣NBSP␣␣b` becomes `a NBSP b` —
the blank runs on either side collapse to one space each, but the NBSP
itself survives. A blank run before an NBSP at the start of a line is
trimmed, because the NBSP is content and the blanks are leading. Vertical
tab (`0x0B`), form feed (`0x0C`), and a byte order mark at the head of the
file are likewise ordinary bytes: they are never removed, never treated
as line breaks, and blanks beside them follow the ordinary rules — so a
blank run between a BOM and the first letter is an inner run and becomes
one space.

## How the scan is organized

Two facts about the output shape the implementation. First, the output can
never be longer than the input, because blank runs only ever shrink or
disappear. So the output buffer is allocated once, at exactly the input
size, and the final write is a single slice of that buffer — no growing
arrays, no concatenation, no second pass. Second, everything the transform
needs to know about the current line fits in two booleans: whether any
ordinary byte has been emitted on the line yet, and whether a blank run
has been seen after that content. A pending blank run is only a promise:
it becomes one space if another ordinary byte follows on the same line,
and it evaporates if an LF or the end of the file arrives first. Leading
blanks are not even remembered, since they can never become anything.

Rather than dispatching on every single byte, the scan moves in stretches.
When it meets a blank, a tight inner loop skips the entire run testing
only for the two blank values. When it meets an ordinary byte, a tight
inner loop copies the whole stretch of ordinary bytes, testing only for
the three special values. After skipping a blank run, control falls
straight through to handling whatever byte follows the run instead of
returning to the top of the loop and dispatching on it a second time,
which keeps the per-word overhead as low as this design allows. The whole
program is one `readdirSync` to find the input, one `readFileSync`, the
scan, one `mkdirSync` for the output directory, and one `writeFileSync`.
There is no other I/O, no logging, and only one module is loaded.

This stretch-based shape was not the first version. The first version was
a plain per-byte state machine, and before settling, several variants were
benchmarked against each other on roughly 8.7 MB synthetic inputs of
different shapes: prose-like text with mixed blank runs, very long lines
with almost no blanks, blank-heavy input that shrinks to almost nothing,
single-letter tokens separated by single spaces, and text with no blanks
at all. Copying ordinary stretches with a native `Buffer.set` was quickest
on long unbroken stretches but far slower on ordinary prose, because the
per-word call overhead swamped the copying. A fast path for bytes above
`0x20` also lost. The stretch-copying scan with blank-run skipping and
fall-through handling was the only variant that beat the plain state
machine on every input shape, typically by about a fifth to nearly a half
depending on the shape, so that is the version that stayed. On the
prose-like 8.67 MB input it runs end to end — process start, read, scan,
write — in roughly 175 ms locally, comfortably inside a two-second budget,
with the scan itself taking only a few tens of milliseconds.

## Edge cases, spelled out

Empty input is not an error: the output directory is created, an empty
output file is written, and the exit code is zero. A file containing only
blanks and no newline becomes an empty file; a file containing only blanks
and newlines becomes just those newlines, one empty line per input line.
Runs of consecutive empty lines pass through unchanged. Trailing blanks
before an LF, and trailing blanks at end of file with no LF after them,
are both dropped. A single space between two words stays a single space;
a single tab between two words becomes a single space, since the surviving
separator is always a space regardless of what the run was made of. Very
long blank runs — hundreds of thousands of spaces inside a line — cost
only the tight skipping loop and collapse to the same one space as a run
of two.

For local testing only, the input and output directories can be redirected
with the `INPUT_DIR` and `OUTPUT_DIR` environment variables. When those
are not set, the directories are exactly `/input` and `/output`, as the
task specifies. Correctness was checked with byte-exact expected outputs
for the cases above, plus a few hundred randomized inputs — mixing blanks,
tabs, LFs, VT, FF, NBSP bytes, BOM bytes, and multibyte fragments —
compared against a slow reference implementation written directly from the
specification, line by line.

## Running it

With Node 22, from the repository root:

```sh
node main.ts
```

That is all there is to it: no install step, no dependencies, no flags.
