# orion-lang-fill

One prompt in, the model's answer out, unchanged.

**What this is for, and what it is not.** It exists so one language driver can ask a Workers AI model
to fill a single missing string and get the answer back untouched, with a hard daily cap counted before
the model is called. It is not a general-purpose AI proxy: it takes one prompt shape, it refuses
anything that is not a JSON object with a non-empty prompt, it spends nothing on a GET, and the path
segment is the only thing keeping it private. If you found this deployed and want an AI endpoint for
something else, deploy your own with its own cap - do not widen this one. Deployed by the lane that holds the Cloudflare
deploy credential; called by the language driver with nothing but a URL, so no API token ever sits
in a sandbox or a repository.

## Contract

`POST /<FILL_PATH>` with JSON `{"prompt": "...", "max_tokens": 400, "model": "@cf/..."}` returns:

```json
{ "answer": "<the model's response, byte for byte>",
  "raw": { "...": "the binding's whole reply, untouched" },
  "meta": { "model": "...", "max_tokens": 400, "day": "2026-12-17", "used": 12, "cap": 300 } }
```

`GET /<FILL_PATH>` returns `{ok, day, used, cap, remaining}` and spends nothing, so a driver can look
before it starts.

Refusals: `404` wrong path, `405` wrong method, `400` body not a JSON object / prompt not a non-empty
string, `413` prompt over `MAX_PROMPT_CHARS` (refused, never truncated), `429` daily cap spent,
`502` the binding threw.

## What it deliberately does not do

- It does not trim, normalise, escape, re-wrap or otherwise tidy `answer`. A worker that tidied would
  hide exactly the failures the prover in front of it exists to catch.
- It does not retry and does not fall back to another model. A bad answer is the caller's to see.
- It does not judge acceptability. That is the prover's job.

## The cap

`DAILY_CAP` calls per UTC day, counted in KV *before* the model is called, so a timeout or a crash
still spends a slot and the cap errs towards refusing. Worst case at the limits in `wrangler.toml`:
300 calls x (2,000 chars ~= 560 input tokens) = 0.168M input tokens at 4,119 neurons/M = 692, plus
300 x 400 output tokens = 0.12M at 34,868 neurons/M = 4,184. About **4,876 neurons a day**, under
half of the 10,000 free allocation, so a runaway driver cannot spend a free day's quota.

KV increments are not atomic; a handful of calls can slip past the boundary at the same instant.
The gap between 4,876 and 10,000 is the margin that covers it.

## Deploy

```sh
cd workers/lang-fill
npx wrangler kv namespace create LANG_FILL_CAP     # paste the id into wrangler.toml
npx wrangler deploy --var FILL_PATH:$(node -e "console.log(require('crypto').randomBytes(12).toString('hex'))")
```

The deployed URL is `https://orion-lang-fill.<account>.workers.dev/<FILL_PATH>`. The path segment is
the only thing keeping the worker private; rotating it is changing the var and redeploying. It is not
a money credential: the cap bounds spend whether or not the path leaks.

## Test

```sh
node --test test/guard.test.mjs
```

Nine tests against the real handler with a fake AI binding and a fake KV. Both conditions above are
proven able to fail: moving the cap boundary from `>=` to `>` turns tests 1 and 2 red, and adding a
`.trim()` to the answer turns test 4 red.
