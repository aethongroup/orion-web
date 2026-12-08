/* A fixed string at a path nothing else claims. Its only job is to tell "this account's Functions
   are not being invoked" apart from "this route was never deployed": if this answers, routing works;
   if it 404s on GET, the static layer is answering for a function that exists. */
export async function onRequestGet() {
  return new Response('orion-probe-ok', {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
  });
}
