/**
 * One pointer, one terminal event. Avoid retaining window listeners when an
 * inspector or timeline row is replaced during a drag. Only cancel events
 * restore the baseline; a pointer release is the sole commit path.
 */
export function drag(start, { move, commit, cancel, capture = true }) {
  const el = start.currentTarget,
    id = start.pointerId;
  let finished = false;
  const controller = new AbortController();
  const listen = (target, name, cb) =>
    target.addEventListener(name, cb, { signal: controller.signal, capture: true });
  const own = (cb) => (event) => {
    if (event.pointerId === id) cb?.(event);
  };
  function end(event, abort) {
    if (finished) return;
    finished = true;
    controller.abort();
    if (capture && el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
    (abort ? cancel : commit)?.(event);
  }
  listen(window, "pointermove", own(move));
  listen(
    window,
    "pointerup",
    own((e) => end(e, false)),
  );
  listen(
    window,
    "pointercancel",
    own((e) => end(e, true)),
  );
  listen(window, "blur", (e) => {
    if (e.target === window) end(e, true);
  });
  listen(window, "keydown", (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    end(e, true);
  });
  if (capture) {
    el.setPointerCapture?.(id);
    listen(
      el,
      "lostpointercapture",
      own((e) => end(e, true)),
    );
  }
  return () => end(start, true);
}
