/* No /api route lives on this site, and until now the site said so in the worst possible way: Pages
   answered every /api/* path with its own 404 document, text/html, 762 bytes. A caller cannot tell that
   apart from a real endpoint that is broken, and the shell's own page calls /api/apps, so the product
   looked alive and was wrong with no error anywhere.

   The honest answer is a JSON 404 that names where those routes actually live:
   - /api/apps and /api/health are the installed host's own paths, served by orion_host.py when the
     shell runs on a device (declared in tools/api-host-paths.json), never by this web page;
   - /api/chat is LUCID's, at an absolute https://lucid-aethon.pages.dev/api/chat URL, not a path here.

   This file's job is narrow: no /api path on this site may ever answer text/html again. tools/check-api-json.mjs
   proves it on every deploy by reading the live deployment back. */
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const body = {
    ok: false,
    error: 'not_here',
    path: url.pathname,
    detail:
      'This site has no API. /api/apps and /api/health are served by the installed ORION host ' +
      '(orion_host.py) when the shell runs on a device, not by the web page. /api/chat belongs to LUCID ' +
      'at https://lucid-aethon.pages.dev/api/chat.',
  };
  return new Response(JSON.stringify(body, null, 1) + '\n', {
    status: 404,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    },
  });
}
