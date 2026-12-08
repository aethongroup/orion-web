/* ORION's chat endpoint for LUCID inside the shell.
 *
 * The shell is a static site, so without this "Ask LUCID" could only answer from the local rule
 * engine: the window in front, the theme, the files, the clock. This is the one place where a
 * question the rules cannot answer reaches an online model.
 *
 * The chain below is the same free chain LUCID's own web app falls back to when its server
 * endpoint is not there: the request is shaped like an OpenAI chat completion and the answer comes
 * back in the same shape, so the client does not care which provider answered.
 *
 * No key is stored here and nothing is logged: the function takes the conversation, tries the
 * providers in order, and returns the first real answer. On total failure it returns 502 and the
 * shell falls back to the rule engine and says so in its badge.
 */

const PROVIDERS = [
  { url: 'https://text.pollinations.ai/openai', model: 'openai' },
  { url: 'https://text.pollinations.ai/openai', model: 'mistral' }
];

const MAX_MESSAGES = 20;
const MAX_CHARS = 12000;
const UPSTREAM_TIMEOUT_MS = 25000;

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*'
    }
  });
}

function cleanMessages(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const m of input.slice(-MAX_MESSAGES)) {
    if (!m || typeof m.content !== 'string') continue;
    if (m.role !== 'system' && m.role !== 'user' && m.role !== 'assistant') continue;
    const content = m.content.slice(0, MAX_CHARS);
    if (!content.trim()) continue;
    out.push({ role: m.role, content: content });
  }
  return out;
}

export async function onRequestPost(context) {
  const { request } = context;
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: 'bad_json' }, 400);
  }
  const messages = cleanMessages(body && body.messages);
  if (!messages.length) return json({ error: 'no_messages' }, 400);

  const failures = [];
  for (const p of PROVIDERS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, UPSTREAM_TIMEOUT_MS);
    try {
      const res = await fetch(p.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: p.model, messages: messages, stream: false }),
        signal: ctl.signal
      });
      if (!res.ok) { failures.push(p.model + ' ' + res.status); continue; }
      const data = await res.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text || !String(text).trim()) { failures.push(p.model + ' empty'); continue; }
      return json({ choices: [{ index: 0, message: { role: 'assistant', content: String(text).trim() } }] }, 200);
    } catch (e) {
      failures.push(p.model + ' ' + ((e && e.message) || String(e)));
    } finally {
      clearTimeout(timer);
    }
  }
  return json({ error: 'upstream', detail: failures.join(', ') }, 502);
}

export async function onRequestGet() {
  return json({ ok: true, endpoint: 'chat', method: 'POST' }, 200);
}
