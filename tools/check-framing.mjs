#!/usr/bin/env node
/* RETIRED. Kept as a stub so an old script that still calls it does not fail confusingly.

   What it tested: that every product ORION embeds in a frame allows ORION's origins to frame it. That
   guarantee no longer exists - every product in the launcher list is frame:false and frame:true appears
   nowhere in index.html - so from the day the last product stopped being embedded, this check found an
   empty list, printed "no framed products" and exited 0. It compared nothing for as long as nobody read
   the output, which is the failure mode it was supposed to prevent.

   What replaced it: tools/check-products.mjs, which asks every product URL for an answer, requires 200,
   requires a real page, and requires it not to be this shell. That is the question the launcher
   actually depends on. If framing ever comes back, do not restore this file as it was: make the empty
   list fail, so a list that changes shape cannot pass by having nothing in it. */
console.log('check-framing: retired - products are no longer embedded; tools/check-products.mjs covers what the launcher needs');
process.exit(0);
