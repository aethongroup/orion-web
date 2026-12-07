/* NEGATIVE CONTROL for tests/opening-timing.html. Not a build, not referenced by the shell.
 *
 * It hides the mark only from inside a requestAnimationFrame callback, which is the fault the
 * harness has to be able to see. With ?noraf=1 no callback is ever delivered, so this control
 * never hides; with frames alive it hides on the app's report like a correct one.
 *
 * Purpose: prove the test has teeth. A test that only ever passes cannot tell you anything.
 */
(function () {
  var root = document.createElement('div');
  root.id = 'orionopen';
  root.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;background:#07090f';
  document.body.appendChild(root);
  var t0 = performance.now();
  function frame() {
    if (window.__orionUp && performance.now() - t0 > 650) {
      try { root.remove(); } catch (e) {}
      return;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
