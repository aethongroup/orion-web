/* A route that exists only when the Functions bundle is deployed.
 *
 * The static layer on this site answers an unknown path with its own 404 document, so any path that a
 * deployment can serve from disk is a poor witness for "the bundle is here". /api/probe is not on disk:
 * functions/api/[[path]].js answers every other /api/* path with a JSON 404, and this file answers only
 * this one, with JSON. If the bundle is missing, the request falls through to the static 404 - HTML, a
 * different content type and a different body - which is exactly what the assertion must refuse.
 *
 * Proved both ways in the local Pages router on 2026-12-15:
 *   with functions/:    /api/probe -> 200 application/json {"ok":true}
 *   without functions/: /api/probe -> 404 text/html (the site's 404 document)
 *
 * tools/ship.sh asserts this path after deploying, with --expect-json.
 */
export async function onRequestGet() {
  return new Response(JSON.stringify({ ok: true, probe: 'orion-api-probe' }) + '\n', {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
