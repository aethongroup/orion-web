# Batch 0091 - the drawn-key fill, 2,801 cells recorded as agent

This note sits beside the records because the records themselves cannot say what a batch was. Read a
`<locale>.provenance.json` and every cell looks individual; these 2,801 were written by one pass and
recorded as a batch, and a reader deserves to see which pass and how big it was rather than a gap.

## What was recorded, and when

- Patch `0091-rec-drawn-keys-complete-vs-main-f329f98`, applied on 2026-12-17 against main `f329f98`,
  filled the keys the shell draws into every pack that was short of them. Measured against `f329f98`:
  2,710 (locale, key) cells added and no cell main already carried changed - the patch overlays the
  packs rather than replacing them, which is why it was rebuilt rather than rebased.
- Recorded origins: **2,686 `agent`** and **24 `english-copy`** (those 24 are byte-identical to the
  English string, which is what `english-copy` means).

## Why `agent`, and what it does not claim

`agent` says an assistant wrote the value: not a translation engine, and no person has reviewed it.
That is what is known here. The batch arrived in the tree through one lane's patch, no engine run is
recorded for these cells anywhere in this tree, and no person has read them. The OS shell packs carry
English in the same cells, so the text did not come from the shell tree either.

`machine` would have been the convenient label and a false one: it tells a reader that a translation
engine produced the words, and nothing here establishes that.

## What is still owed

`agent` is an honest label, not a substitute for a person reading the words. A native-review pass per
language is owed for these cells: a person who speaks the language reads them and records
`provenance.py --review <locale>::<key>`, which moves the cell from "an assistant wrote this" to
"a person checked this". Until then the picker shows no reviewed line for them, which is the truth.

The 2,710 ids, exactly: every cell this patch adds to the packs under `lang/`. Reproduce with

    git diff f329f98 HEAD -- lang | grep '^+' | grep -o '"[a-z0-9_]*":'
