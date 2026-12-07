/* Subject assertion for every screenshot gate on the web.

   A picture of the wrong thing is worse than a failed gate, because the picture gets quoted as
   evidence. Before reading any pixel, assert that the page in front of the camera is ORION, that it
   is the build under test, and that the element the measurement is about is actually there.

   Run this in the SAME browser call as the measurement, immediately before the capture, and do not
   capture if it throws:

     const sub = await __subject({ build: 'orion-web-v163', elements: ['#desktop', '#homegrid'] });
     ...measure, then screenshot

   It throws with a single line beginning "WRONG SUBJECT:" listing every reason, so a failure is
   loud in the tool result and nothing downstream can mistake it for a pass.
*/
window.__subject = async function (expect) {
  var e = expect || {};
  var wantOrigin = e.origin || 'https://orion-2t5.pages.dev';
  var problems = [];

  if (location.origin !== wantOrigin) problems.push('origin is ' + location.origin + ', not ' + wantOrigin);

  var title = document.title || '';
  if (!/^\s*ORION\b/i.test(title)) problems.push('document title is "' + title + '", not ORION');

  if (e.build) {
    var seen = '';
    try {
      var res = await fetch('/version.json?subject=' + Date.now(), { cache: 'no-store' });
      seen = (await res.json()).build || '';
    } catch (err) { seen = '(version.json unreadable: ' + err.message + ')'; }
    if (seen !== e.build) problems.push('build is ' + seen + ', not ' + e.build);
  }

  var sels = e.elements || ['#desktop'];
  sels.forEach(function (sel) {
    var el = document.querySelector(sel);
    if (!el) { problems.push('missing ' + sel); return; }
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
      problems.push(sel + ' is present but not visible (' + cs.display + '/' + cs.visibility + '/' + cs.opacity + ')');
    }
  });

  if (e.extra && typeof e.extra === 'function') {
    var more = e.extra() || [];
    problems = problems.concat(more);
  }

  if (problems.length) throw new Error('WRONG SUBJECT: ' + problems.join('; '));
  return { ok: true, origin: location.origin, title: title, build: e.build || '(not asserted)' };
};
