// Runs at document_start, only on sites with an active respray. Reading the saved respray takes a few milliseconds, and a
// fast page can paint before that, so nothing is painted until content.js has applied the respray.
(() => {
  if (window.top !== window || globalThis.__resprayApplied) return;
  const style = document.createElement("style");
  style.setAttribute("data-respray-ui", "hold");
  style.textContent = "html { visibility: hidden !important; }";
  (document.documentElement || document).append(style);
  const release = () => { clearTimeout(timer); style.remove(); delete globalThis.__resprayRelease; };
  const timer = setTimeout(release, 400); // never keep a page hidden if something goes wrong
  globalThis.__resprayRelease = release;
})();
