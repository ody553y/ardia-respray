// Zap tests. Fixture pages first (picker, selectors, css, persistence), then real public pages.
// Hidden Ardia instances: "zap" on port 9401 (fixtures), "zap-sites" on port 9414 (public pages).
// Public pages are read only: no sign-in, no posting. Set RESPRAY_SCRATCH to a scratch folder for output.
// ZAP_ONLY=prefix1,prefix2 runs only matching checks. ZAP_SITES=0 skips the public pages.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, serve, until, wait } from "./harness.mjs";

const SCRATCH = process.env.RESPRAY_SCRATCH || join(process.env.HOME, ".respray-test");
const SHOTS = join(SCRATCH, "zap-shots");
mkdirSync(SHOTS, { recursive: true });
const ONLY = process.env.ZAP_ONLY ? process.env.ZAP_ONLY.split(",") : null;
const SITES = process.env.ZAP_SITES !== "0";

const results = [];
const check = async (name, fn) => {
  if (ONLY && !ONLY.some((k) => name.startsWith(k))) return;
  try {
    await fn();
    results.push(["PASS", name]);
    console.log("PASS", name);
  } catch (error) {
    const message = String(error.message || error).split("\n").slice(0, 8).join(" | ");
    results.push(["FAIL", name, message]);
    console.log("FAIL", name, "::", message);
  }
};
const J = JSON.stringify;

// ---- helpers -----------------------------------------------------------------------------------------------
const count = (p, sel) => p.eval(`document.querySelectorAll(${J(sel)}).length`);
// Nodes matching sel that are not display:none.
const shown = (p, sel) => p.eval(`[...document.querySelectorAll(${J(sel)})].filter(e => getComputedStyle(e).display !== 'none').length`);
const centre = (p, sel) => p.eval(`(() => { const e = document.querySelector(${J(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const pickSelector = (p, sel) => p.isolated(`Respray.zap._t.thisSelector(document.querySelector(${J(sel)}))`);
const levelsOf = (p, sel) => p.isolated(`Respray.zap._t.levelsFor(document.querySelector(${J(sel)})).map(l => ({ sel: l.sel, n: l.matches.length }))`);
const ui = (p) => p.isolated("Respray.zap._t.ui()");
const active = (p) => p.isolated("Respray.zap.active");

// Saves zaps for `host` through the plugin's own path (worker putRespray, then sync). One respray, id "zap-test".
const saveZaps = async (a, host, selectors) => {
  const w = await a.worker();
  const zaps = selectors.map((s, i) => ({ id: `z${i}`, kind: s.kind || "this", selector: s.selector, label: s.label || s.selector }));
  await w.eval(`(async () => {
    const b = Respray.blank(${J(host.replace(/^www\./, ""))}, "zap test");
    b.id = "zap-test"; b.zaps = ${J(zaps)};
    await putRespray(b); await sync();
  })()`);
  w.close();
};
const startPicker = (p, zaps = [], extra = "") => p.isolated(`Respray.zap.start({ host: "127.0.0.1", zaps: ${J(zaps)}, onChange(z) { window.__zs = z; }, onDone() { window.__done = (window.__done || 0) + 1; }${extra} })`);

// ---- fixture pages ----------------------------------------------------------------------------------------
const HASHED = `<!doctype html><html><head><title>hashed</title></head><body>
<header id=":r0:"><button class="css-1dbjc4n r-1777fci sc-xyz" aria-label="Notifications">bell</button><span class="_a1b2c3">logo</span></header>
<nav><a class="css-9z8y7x" href="/home">Home</a><a class="radix-42 r-1ju3" href="/explore">Explore</a></nav>
<main><div class="css-1dbjc4n"><div class="ember123 r-9q1"><p>text</p></div></div></main>
<aside><section class="css-abc12 x-1abc" id="radix-3-news"><h2>Today</h2><div class="css-zz9">news one</div></section><section class="card"><h2>Other</h2></section></aside>
</body></html>`;

// A feed that re-orders and re-hashes on every load (?order=normal|reverse|shuffle&build=a|b). Only the first six are rendered.
const FEED = `<!doctype html><html><head><title>feed</title></head><body>
<main id="feed"></main>
<script>
const params = new URLSearchParams(location.search);
const ids = [1, 2, 3, 4, 5, 6, 7, 8];
const order = params.get("order") === "reverse" ? ids.slice().reverse() : params.get("order") === "shuffle" ? [5, 1, 8, 3, 7, 2, 6, 4] : ids;
const build = params.get("build") || "a";
const hash = (n) => build + "x" + (n * 7919).toString(36);
const feed = document.getElementById("feed");
for (const n of order.slice(0, 6)) {
  const art = document.createElement("article");
  art.setAttribute("data-testid", "tweet");
  art.className = "css-" + hash(n);
  if (build === "b") { const wrap = document.createElement("div"); wrap.className = "r-" + hash(n); art.append(wrap); }
  const a = document.createElement("a"); a.href = "/user/status/" + (1000 + n); a.className = "r-link" + build;
  const t = document.createElement("time"); t.setAttribute("datetime", "2026-01-0" + n + "T00:00:00Z"); t.textContent = n + "h";
  a.append(t);
  const p = document.createElement("p"); p.textContent = "post " + n;
  if (n === 3 || n === 6) { const ad = document.createElement("span"); ad.setAttribute("data-testid", "placementTracking"); ad.textContent = "Ad"; art.append(ad); }
  art.append(a, p);
  feed.append(art);
}
</script></body></html>`;

const STRICT = `<!doctype html><html><head><title>strict</title></head><body><main><button id="buy" aria-label="Buy now">Buy</button><p class="promo" data-testid="promo">promo</p><p>keep</p></main></body></html>`;

const SHADOW = `<!doctype html><html><head><title>shadow</title></head><body>
<x-card id="card"></x-card><p>after</p>
<script>
const host = document.getElementById("card");
const root = host.attachShadow({ mode: "open" });
root.innerHTML = '<style>button{width:120px;height:40px}</style><button class="css-q1w2e3">shadow button</button>';
</script></body></html>`;

// A transparent full-page layer sits over a button. Picking must skip the layer and reach the button; empty space gives nothing.
const OVERLAY = `<!doctype html><html><head><title>overlay</title></head><body>
<button id="under" style="position:absolute;left:40px;top:40px;width:160px;height:50px">under the layer</button>
<div id="layer" style="position:fixed;inset:0;background:transparent"></div>
</body></html>`;

// Signed-in X home, simulated from public structure: hashed r-/css- classes, a virtualised timeline (cellInnerDiv rows,
// absolutely positioned with transforms, re-rendered as the window moves), tweets, a nav bar and a sidebar of labelled cards.
const XHOME = `<!doctype html><html><head><title>Home / X</title></head><body>
<div id="root" class="css-175oi2r r-13awgt0">
  <header class="css-1dbjc4n r-1habvwh"><nav role="navigation" aria-label="Primary" class="css-1dbjc4n r-1x5b3w">
    <a data-testid="AppTabBar_Home_Link" aria-label="Home" href="/home" class="css-4rbku5 r-1ny4l3l"><span class="r-x1">Home</span></a>
    <a data-testid="AppTabBar_Explore_Link" aria-label="Explore" href="/explore" class="css-4rbku5 r-1ny4l3l"><span class="r-x1">Explore</span></a>
    <a data-testid="AppTabBar_Grok_Link" aria-label="Grok" href="/i/grok" class="css-4rbku5 r-1ny4l3l"><span class="r-x1">Grok</span></a>
    <a data-testid="AppTabBar_Notifications_Link" aria-label="Notifications" href="/notifications" class="css-4rbku5 r-1ny4l3l"><span class="r-x1">Notifications</span></a>
    <a data-testid="AppTabBar_Profile_Link" aria-label="Profile" href="/user" class="css-4rbku5 r-1ny4l3l"><span class="r-x1">Profile</span></a>
  </nav></header>
  <main class="css-1dbjc4n r-1habvwh" role="main">
    <div aria-label="Home timeline" role="region" id="timeline" class="css-1dbjc4n" style="position:relative;height:1200px"></div>
  </main>
  <div data-testid="sidebarColumn" class="css-1dbjc4n r-1habvwh">
    <section aria-label="Subscribe to Premium" class="css-1dbjc4n r-p1n3y5"><h2 class="css-901oao r-b88u0q">Subscribe to Premium</h2><a href="/i/premium_sign_up" class="css-4rbku5">Subscribe</a></section>
    <section aria-label="Today's News" class="css-1dbjc4n r-p1n3y5"><h2 class="css-901oao">Today's News</h2><a href="/news/1" class="css-4rbku5">Story one</a></section>
    <section aria-label="What's happening" class="css-1dbjc4n r-p1n3y5"><h2 class="css-901oao">What's happening</h2><a href="/search?q=nasa" class="css-4rbku5">#Artemis</a></section>
    <section aria-label="Who to follow" class="css-1dbjc4n r-p1n3y5"><h2 class="css-901oao">Who to follow</h2><a href="/esa" class="css-4rbku5">ESA</a></section>
  </div>
</div>
<script>
let start = 0;
const timeline = document.getElementById("timeline");
// Rows are laid out by measured height, the way a virtualised list does it: each row sits under the rows above it.
// A row's divider is its bottom padding. Heights differ (every other post is longer), and a ResizeObserver re-lays the
// rows whenever one changes size, including when a zap hides it.
const relayout = () => {
  let y = 0;
  for (const row of timeline.querySelectorAll('[data-testid="cellInnerDiv"]')) {
    if (row.offsetHeight === 0) continue; // hidden rows take no space
    row.style.transform = 'translateY(' + y + 'px)';
    y += row.offsetHeight;
  }
  timeline.style.height = y + 'px';
};
const ro = new ResizeObserver(() => relayout());
const render = () => {
  const rows = [];
  for (let i = 0; i < 6; i++) {
    const id = 1001 + start + i;
    const long = id % 2 === 0 ? '<p class="css-901oao">' + 'more text on this post, long enough to wrap onto another line. '.repeat(4) + '</p>' : '';
    rows.push('<div data-testid="cellInnerDiv" class="css-1dbjc4n r-18u37iz" style="position:absolute;left:0;right:0;top:0;padding-bottom:12px">' +
      '<article data-testid="tweet" role="article" class="css-175oi2r r-1iusvr4"><div class="r-1s2bzr4"><div class="css-1dbjc4n r-tr' + id + '">' +
      '<a href="/nasa/status/' + id + '" class="css-4rbku5 r-x7"><time datetime="2026-02-0' + ((i % 9) + 1) + 'T10:00:00Z">' + (i + 1) + 'h</time></a>' +
      '<div data-testid="tweetText" class="css-901oao">post ' + id + '</div>' + long +
      '<div role="group" aria-label="' + (i + 2) + ' replies" class="css-1dbjc4n"><button data-testid="reply" class="css-4rbku5">Reply</button></div>' +
      '</div></div></article></div>');
  }
  timeline.innerHTML = rows.join("");
  ro.disconnect();
  for (const row of timeline.querySelectorAll('[data-testid="cellInnerDiv"]')) ro.observe(row);
  relayout();
};
window.setStart = (n) => { start = n; render(); };
render();
</script>
</body></html>`;

// A page with a button to zap, a list to get several related levels, and nothing else. The isolation checks count
// every event this page's listeners see while the zap UI is used.
// Plain watch links (one digit in the id, so the href scores low) on items with 70 id'd descendants each. The ids repeat across
// items, as YouTube's #dismissible and #thumbnail do, so only the link identifies an item. More id keys than the cap used to push
// the link key out and leave the selector positional.
const PLAIN_WATCH = `<!doctype html><html><head><title>plainwatch</title></head><body><div id="contents">${[0, 1, 2].map((r) =>
  `<ytd-video-renderer class="vr"><div id="dismissible">${Array.from({ length: 70 }, (_, i) => `<span id="seg-${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}"></span>`).join("")}<a id="video-title" href="/watch?v=q${String.fromCharCode(97 + r)}-Zu4">Video ${r}</a></div></ytd-video-renderer>`).join("")}</div></body></html>`;
const FIXTURE_PORT = 9401; // the "zap" Ardia instance (see run)
const ISOLATE = `<!doctype html><html><head><title>isolate</title></head><body>
<button id="go" style="position:absolute;left:40px;top:40px;width:120px;height:40px">Go</button>
<ul role="list" id="list" style="position:absolute;left:300px;top:40px;margin:0;padding:0;list-style:none">
  <li class="row"><button class="item" style="width:160px;height:40px">A</button></li>
  <li class="row"><button class="item" style="width:160px;height:40px">B</button></li>
  <li class="row"><button class="item" style="width:160px;height:40px">C</button></li>
</ul>
<p style="height:3000px"></p></body></html>`;
const ISOLATE_TYPES = ["pointerdown", "pointerup", "pointermove", "pointerover", "pointerout", "pointerenter", "pointerleave",
  "mousedown", "mouseup", "mousemove", "mouseover", "mouseout", "mouseenter", "mouseleave", "click", "dblclick", "auxclick",
  "contextmenu", "touchstart", "touchmove", "touchend", "keydown", "keyup", "keypress", "dragstart", "selectstart", "wheel"];

// Video items with tracking parameters that change every load: the stable identity is the path and ?v=.
const VIDEOS = `<!doctype html><html><head><title>videos</title></head><body><ytd-app><div id="contents">
<ytd-video-renderer><a id="video-title" href="/watch?v=abc123&pp=xyz987&ref=feed">First video</a></ytd-video-renderer>
<ytd-video-renderer><a id="video-title" href="/watch?v=def456&pp=uvw654&ref=feed">Second video</a></ytd-video-renderer>
</div></ytd-app></body></html>`;

// Items whose only classes are utilities (Tailwind): none of them may be used to name the element.
const UTILITY = `<!doctype html><html><head><title>utility</title></head><body><main>
<p>intro</p>
<div class="flex fixed inset-x-0 p-4 text-sm shrink-0 md:flex w-full" id="u1">one</div>
<div class="flex fixed inset-x-0 p-4 text-sm shrink-0 md:flex w-full">two</div>
</main></body></html>`;

// A single-page app: links change the path with pushState and re-render the view. A promo card belongs to the home view only.
const SPA = `<!doctype html><html><head><title>spa</title></head><body>
<div id="app"></div>
<script>
const app = document.getElementById("app");
const views = {
  "/": () => '<section aria-label="Promo" class="card-x1"><h2>Promo</h2></section>' +
    '<ul role="list" id="list">' + [1, 2, 3].map(n => '<li class="item-' + n + '"><a href="/item/' + n + '" data-nav="' + n + '">Item ' + n + '</a></li>').join("") + '</ul>',
  "/item": (n) => '<h2 class="view-title">Item ' + n + '</h2><a href="/" data-nav="home">Back to list</a>',
};
const show = (path) => {
  const m = path.match(/^\\/item\\/(\\d+)$/);
  app.innerHTML = m ? views["/item"](m[1]) : views["/"]();
};
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href^='/']");
  if (!a) return;
  e.preventDefault();
  history.pushState({}, "", a.getAttribute("href"));
  show(location.pathname);
});
addEventListener("popstate", () => show(location.pathname));
show(location.pathname);
</script></body></html>`;

const HANDLERS = `<!doctype html><html><head><title>handlers</title></head><body>
<button id="go" onclick="window.clicks=(window.clicks||0)+1">Go</button><p>filler</p>
<script>
window.pageMouse = 0; window.docClicks = 0; window.winClicks = 0; window.winMouse = 0;
document.addEventListener("mousedown", () => window.pageMouse++, true);
document.addEventListener("pointerdown", () => window.pageMouse++, true);
document.addEventListener("click", () => window.docClicks++, true);
// Window capture listeners that run before any document listener: they must not see picking events either.
window.addEventListener("mousedown", () => window.winMouse++, true);
window.addEventListener("click", () => window.winClicks++, true);
window.keyHits = 0;
window.addEventListener("keydown", (e) => { if (e.key === "x") window.keyHits++; }, true);
</script>
<a id="away" href="#moved" style="position:absolute;left:300px;top:40px;display:inline-block;width:120px;height:40px">away link</a>
<div style="height:4000px"></div>
</body></html>`;

// ---- fixture checks ---------------------------------------------------------------------------------------
const fixtureChecks = async (a, f, strictUrl) => {
  await check("selectors: generated tokens are never used", async () => {
    const p = await a.page(`${f}/hashed`);
    const picks = {
      button: await pickSelector(p, 'button[aria-label="Notifications"]'),
      home: await pickSelector(p, 'a[href="/home"]'),
      explore: await pickSelector(p, 'a[href="/explore"]'),
      news: await pickSelector(p, "#radix-3-news"),
      newsHeading: await pickSelector(p, "aside section h2"),
      text: await pickSelector(p, "main p"),
    };
    console.log("   selectors:", J(picks));
    for (const [key, sel] of Object.entries(picks)) {
      assert.equal(await count(p, sel), 1, `${key} "${sel}" must match exactly one node`);
      assert.doesNotMatch(sel, /css-|r-1777|r-1ju|r-9q1|_a1b2|sc-xyz|radix|ember|:r0:|abc12|zz9|9z8y|x-1abc/, `${key} uses a generated token`);
    }
    await p.close();
  });

  await check("css: each rule is validated alone; a broken selector only drops itself", async () => {
    const p = await a.page(`${f}/hashed`);
    const out = await p.isolated(`Respray.zap.css([{selector:'a/*'},{selector:'button[aria-label="Notifications"]'},{selector:'div;}'},{selector:'a){display:block} b'},{selector:'#radix-3-news'}])`);
    assert.match(out, /button\[aria-label="Notifications"\]/);
    assert.match(out, /#radix-3-news/);
    assert.equal((out.match(/@layer respray-zap/g) || []).length, 2, "exactly the two valid rules");
    assert.doesNotMatch(out, /display: block/, "no injected rule");
    assert.match(out, /display: none !important/);
    await p.close();
  });

  await check("feed: a this-zap survives reorder and re-hash, and the other posts stay", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    const feedSel = await p.isolated(`Respray.zap._t.thisSelector(document.querySelector('a[href="/user/status/1003"]').closest('article'))`);
    console.log("   feed selector:", feedSel);
    assert.equal(await count(p, feedSel), 1);
    assert.match(feedSel, /status\/1003/, "anchored on the post's own permalink");
    assert.doesNotMatch(feedSel, /nth-of-type|css-|r-link/, "no position, no generated class");
    await saveZaps(a, "127.0.0.1", [{ selector: feedSel }]);
    for (const [order, build] of [["normal", "a"], ["reverse", "a"], ["shuffle", "b"], ["reverse", "b"]]) {
      await p.eval(`location.href = ${J(`${f}/feed?order=${order}&build=${build}`)}`).catch(() => {});
      await wait(500);
      await until(() => p.eval("document.readyState === 'complete'"), "the feed");
      await until(async () => (await count(p, 'article[data-testid="tweet"]')) === 6, "six posts rendered");
      await until(async () => (await shown(p, feedSel)) === 0, `post 3 hidden in ${order}/${build}`, 15000);
      const posts = await p.eval(`({
        rendered: [...document.querySelectorAll('article')].map(a => a.querySelector('a').getAttribute('href')).sort(),
        shown: [...document.querySelectorAll('article')].filter(a => getComputedStyle(a).display !== 'none').map(a => a.querySelector('a').getAttribute('href')).sort(),
      })`);
      assert.ok(posts.rendered.includes("/user/status/1003"), `${order}/${build}: post 3 is in the feed`);
      assert.deepEqual(posts.shown, posts.rendered.filter((h) => h !== "/user/status/1003"), `${order}/${build}: every other post stays`);
    }
    await p.shot(join(SHOTS, "feed-after-rehash.png"));
    await p.close();
  });

  await check("feed: a zap made while only one post has loaded never reaches the posts that load later", async () => {
    const post = (n, dated) => `<article><div><a href="/u/status/${100000 + n}">${dated ? `<time>${n}h</time>` : "link"}</a><a href="/u/status/${100000 + n}/photo/1">photo</a></div><div class="t"><p>post ${n}</p><span data-testid="like">like</span></div></article>`;
    for (const dated of [true, false]) {
      const one = await serve({ "/": `<!doctype html><title>one</title><main id="f">${post(1, dated)}</main>` });
      try {
        const p = await a.page(`${one.url}/`);
        const picks = ["article", "article p", "article .t", "article [data-testid=like]"];
        const sels = []; for (const sel of picks) sels.push(await pickSelector(p, sel));
        await p.eval(`document.getElementById("f").insertAdjacentHTML("afterbegin", ${J(post(2, dated) + post(3, dated))})`);
        for (const [i, sel] of sels.entries()) {
          const texts = await p.eval(`[...document.querySelectorAll(${J(sel)})].map((e) => e.closest("article").querySelector("p").textContent).join()`);
          assert.equal(texts, "post 1", `${picks[i]} (${dated ? "dated" : "numbered"} link): ${sel}`);
        }
        p.close();
      } finally { one.close(); }
    }
  });
  await check("shadow: picking inside an open shadow root gives the host, and its selector is unique", async () => {
    const p = await a.page(`${f}/shadow`);
    const at = await p.eval(`(() => { const b = document.getElementById("card").shadowRoot.querySelector("button"); const r = b.getBoundingClientRect(); return { x: r.left + 5, y: r.top + 5 }; })()`);
    const host = await p.isolated(`(() => { const h = Respray.zap._t.pickAt(${at.x}, ${at.y}); return h ? h.localName + "#" + h.id : null; })()`);
    assert.equal(host, "x-card#card");
    const sel = await pickSelector(p, "#card");
    assert.equal(await count(p, sel), 1);
    await p.close();
  });

  await check("strict CSP: the zap applies on a page that allows no scripts", async () => {
    const p = await a.page(`${strictUrl}/`);
    const sel = await pickSelector(p, '[data-testid="promo"]');
    await saveZaps(a, "127.0.0.1", [{ selector: sel }]);
    await until(async () => (await shown(p, '[data-testid="promo"]')) === 0, "promo hidden under strict CSP");
    assert.equal(await shown(p, "main p:not([data-testid])"), 1, "the other paragraph stays");
    await p.close();
  });

  await check("picking: a click never reaches the page, and the click opens the menu", async () => {
    const p = await a.page(`${f}/handlers`);
    await saveZaps(a, "127.0.0.1", []);
    await startPicker(p);
    await wait(200);
    const at = await centre(p, "#go");
    await p.move(at.x, at.y); await wait(150);
    await p.click(at.x, at.y); await wait(300);
    const seen = await p.eval("({ clicks: window.clicks || 0, docClicks: window.docClicks, pageMouse: window.pageMouse, winClicks: window.winClicks, winMouse: window.winMouse })");
    assert.equal(seen.clicks, 0, "the button's onclick must not run");
    assert.equal(seen.docClicks, 0, "document capture must not see the click");
    assert.equal(seen.pageMouse, 0, "document capture must not see mousedown or pointerdown");
    assert.equal(seen.winClicks, 0, "window capture listeners added by the page must not see the click");
    assert.equal(seen.winMouse, 0, "window capture listeners added by the page must not see mousedown");
    assert.equal(await p.eval("location.pathname"), "/handlers");
    assert.equal((await ui(p)).menuOpen, true, "the click opened the menu");
    await p.shot(join(SHOTS, "menu-over-button.png"));
    await p.key("Escape", "Escape", 27); await wait(200);
    assert.equal((await ui(p)).menuOpen, false, "Escape closes the menu");
    assert.equal(await active(p), true, "...and stays in picking");
    await p.key("Escape", "Escape", 27); await wait(200);
    assert.equal(await active(p), false, "Escape with no menu leaves picking");
    assert.equal(await p.isolated("document.querySelectorAll('[data-respray-ui]').length"), 0, "no UI left behind");
    await p.close();
  });

  await check("picking: wheel scrolling still works", async () => {
    const p = await a.page(`${f}/handlers`);
    await p.eval("document.body.style.minHeight = '4000px'");
    await startPicker(p);
    await wait(200);
    await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 100, y: 100, deltaX: 0, deltaY: 400 });
    await wait(600);
    assert.ok((await p.eval("window.scrollY")) > 0, "the page scrolled while picking");
    await p.key("Escape", "Escape", 27); await wait(200);
    await p.key("Escape", "Escape", 27); await wait(200);
    await p.close();
  });

  await check("editor: an open editor stays clickable above the bar, and Done stays reachable", async () => {
    const p = await a.page(`${f}/hashed`);
    await p.isolated(`(() => {
      const ed = document.createElement("div");
      ed.setAttribute("data-respray-ui", "editor");
      ed.popover = "manual";
      // Like the real editor: the popover's own UA styles (inset:0, margin:auto) are overridden, and the box sits bottom right.
      ed.style.cssText = "position:fixed;left:auto;top:auto;margin:0;right:12px;bottom:12px;width:200px;height:300px;background:#fff;";
      document.documentElement.append(ed);
      ed.showPopover();
      window.__ed = ed;
    })()`);
    await startPicker(p);
    await wait(200);
    const e = await p.isolated("(() => { const r = window.__ed.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left }; })()");
    assert.equal(await p.isolated(`document.elementsFromPoint(${e.x}, ${e.y})[0] === window.__ed`), true, "the editor is on top at its centre");
    const u = await ui(p);
    assert.ok(u.done.x < e.left, `Done is left of the editor, so it is not covered (done ${Math.round(u.done.x)}, editor left ${Math.round(e.left)}, ${J({ bar: u.bar, host: u.host, vw: u.vw })})`);
    await p.click(u.done.x, u.done.y); await wait(250);
    assert.equal(await p.isolated("window.__done"), 1, "Done works with the editor open");
    await p.close();
  });

  await check("keys: arrows walk the target up and back down; Escape steps out", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    await startPicker(p);
    await wait(200);
    const at = await centre(p, 'article[data-testid="tweet"] p');
    await p.move(at.x, at.y); await wait(120);
    await p.click(at.x, at.y); await wait(200);
    const first = (await ui(p)).target;
    assert.ok(first, "a target was picked");
    await p.key("ArrowUp", "ArrowUp", 38); await wait(150);
    const up = (await ui(p)).target;
    assert.notEqual(up, first, "ArrowUp moved to the parent");
    await p.key("ArrowDown", "ArrowDown", 40); await wait(150);
    assert.equal((await ui(p)).target, first, "ArrowDown walked back to the clicked element");
    await p.key("Escape", "Escape", 27); await wait(150);
    await p.key("Escape", "Escape", 27); await wait(200);
    assert.equal(await active(p), false);
    await p.close();
  });

  await check("related slider: levels grow, the track maps across them, and a click commits that level", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    await startPicker(p);
    await wait(200);
    const at = await centre(p, 'article[data-testid="tweet"] p');
    await p.move(at.x, at.y); await wait(120);
    await p.click(at.x, at.y); await wait(200);
    const u = await ui(p);
    assert.ok(u.levels.length >= 2, `the feed post has a broader level (${J(u.levels)})`);
    assert.equal(u.level, 0);
    const y = u.track.y;
    await p.move(u.track.left + 3, y); await wait(120);
    assert.equal((await ui(p)).level, 0, "left end is the narrowest");
    await p.move(u.track.right - 3, y); await wait(120);
    const far = await ui(p);
    assert.equal(far.level, far.levels.length - 1, "right end is the broadest");
    await p.click(u.track.right - 3, y); await wait(250);
    const zs = await p.isolated("window.__zs");
    assert.equal(zs.length, 1, "one zap was committed");
    assert.equal(zs[0].selector, far.levels[far.levels.length - 1].sel, "the committed selector is the broadest level");
    assert.equal(zs[0].kind, "related");
    assert.equal(await active(p), true, "committing keeps picking going");
    await p.close();
  });

  await check("related: each level has strictly more matches, each includes the one before, and level 0 is the post", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    const levels = await levelsOf(p, 'article[data-testid="tweet"]');
    console.log("   related levels:", J(levels.map((l) => [l.sel, l.n])));
    assert.ok(levels.length >= 2);
    assert.equal(levels[0].n, 1, "level 0 is the clicked post only");
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i].n > levels[i - 1].n, "strictly more matches");
    assert.ok(levels[levels.length - 1].n >= 5, "the broadest level covers the feed");
    await p.close();
  });

  await check("related: an ad post widens to the other ad posts through the shared marker", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    const levels = await levelsOf(p, '[data-testid="placementTracking"]');
    console.log("   ad levels:", J(levels.map((l) => [l.sel, l.n])));
    assert.ok(levels.some((l) => l.n === 2 && /placementTracking/.test(l.sel)), "a two-ad level exists");
    await p.close();
  });

  await check("bar: restore peeks the element, leaving hides it again, a click restores it, Done leaves once", async () => {
    const p = await a.page(`${f}/hashed`);
    const zap = [{ id: "z0", kind: "this", selector: 'a[href="/explore"]', label: "Explore" }];
    await saveZaps(a, "127.0.0.1", [{ selector: 'a[href="/explore"]', label: "Explore" }]);
    await until(async () => (await shown(p, 'a[href="/explore"]')) === 0, "explore hidden by the saved zap");
    await startPicker(p, zap);
    await wait(250);
    const icon = (await ui(p)).icons[0];
    assert.ok(icon, "one restore icon for the zap");
    await p.move(icon.x, icon.y); await wait(200);
    assert.equal(await shown(p, 'a[href="/explore"]'), 1, "hovering the icon shows the element");
    await p.move(2, 300); await wait(200);
    assert.equal(await shown(p, 'a[href="/explore"]'), 0, "leaving the icon hides it again");
    await p.move(icon.x, icon.y); await wait(150);
    await p.click(icon.x, icon.y); await wait(250);
    assert.deepEqual(await p.isolated("window.__zs"), [], "the click removed the zap");
    assert.equal((await ui(p)).icons.length, 0, "the bar lists no zaps any more");
    const done = (await ui(p)).done;
    await p.click(done.x, done.y); await wait(250);
    assert.equal(await p.isolated("window.__done"), 1, "Done calls onDone once");
    assert.equal(await active(p), false);
    await p.close();
  });

  await check("x home: a sidebar card, a nav item and a post zap cleanly, and the post hides its row", async () => {
    const card = await pickSelector(await a.page(`${f}/xhome`), 'section[aria-label="Subscribe to Premium"]');
    const nav = await pickSelector(await a.page(`${f}/xhome`), 'a[data-testid="AppTabBar_Grok_Link"]');
    const p0 = await a.page(`${f}/xhome`);
    const post = await p0.isolated(`Respray.zap._t.thisSelector(document.querySelector('a[href="/nasa/status/1002"]').closest('article'))`);
    console.log("   x home selectors:", J({ card, nav, post }));
    for (const [label, sel] of [["card", card], ["nav", nav], ["post", post]]) {
      assert.doesNotMatch(sel, /\.(flex|fixed|shrink-0|inset-x-0|css-|r-)|nth-of-type/, `${label}: no utility class, generated class or position`);
    }
    assert.equal(await count(p0, card), 1, "the card selector matches one element");
    assert.equal(await count(p0, nav), 1, "the nav selector matches one element");
    assert.equal(await p0.isolated(`document.querySelector(${J(post)}).getAttribute("data-testid")`), "cellInnerDiv", "a post's zap is its virtualised row");
    await p0.close();

    await saveZaps(a, "127.0.0.1", [{ selector: card, label: "premium card" }, { selector: nav, label: "grok nav" }, { selector: post, label: "post 1002 row" }]);
    const p = await a.page(`${f}/xhome`);
    await wait(400);
    assert.equal(await shown(p, card), 0, "the premium card is hidden after reload");
    assert.equal(await shown(p, nav), 0, "the Grok nav item is hidden after reload");
    assert.equal(await shown(p, post), 0, "the post's row is hidden after reload");
    const left = await p.eval(`({
      cards: [...document.querySelectorAll('[data-testid="sidebarColumn"] > section')].filter(s => getComputedStyle(s).display !== 'none').map(s => s.getAttribute('aria-label')),
      nav: [...document.querySelectorAll('nav a')].filter(s => getComputedStyle(s).display !== 'none').map(s => s.getAttribute('aria-label')),
    })`);
    assert.deepEqual(left.cards, ["Today's News", "What's happening", "Who to follow"], "the other cards stay");
    assert.deepEqual(left.nav, ["Home", "Explore", "Notifications", "Profile"], "the other nav items stay");
    // Recycle the window: the zapped post moves to another row, and the rows around it still show.
    await p.eval("window.setStart(1)");
    await wait(300);
    assert.equal(await p.eval(`[...document.querySelectorAll('article')].filter(a => getComputedStyle(a.closest('[data-testid=cellInnerDiv]')).display !== 'none').length`), 5, "after recycling, five posts show and the zapped one does not");
    assert.equal(await p.eval(`document.querySelectorAll('a[href="/nasa/status/1002"]').length`), 1, "post 1002 is still rendered, moved to another row");
    assert.equal(await shown(p, post), 0, "and it is still hidden in its row");
    await p.close();
  });

  await check("x home: related for a post widens one container at a time, and never splits a row", async () => {
    const p = await a.page(`${f}/xhome`);
    const levels = await p.isolated(`Respray.zap._t.levelsFor(document.querySelector('a[href="/nasa/status/1002"]').closest('article')).map(l => ({ sel: l.sel, n: l.matches.length, tags: [...new Set(l.matches.map(m => m.getAttribute('data-testid')))], parent: new Set(l.matches.map(m => m.parentElement)).size }))`);
    console.log("   x home related:", J(levels));
    assert.ok(levels.length >= 2, "there is at least one broader level");
    for (const l of levels) assert.deepEqual(l.tags, ["cellInnerDiv"], `${l.sel} matches rows only`);
    assert.equal(levels[1].parent, 1, "the first broader level stays inside one parent list");
    assert.ok(levels.every((l, i) => i === 0 || l.n > levels[i - 1].n), "each level is strictly broader");
    await p.close();
  });

  await check("x home: hiding a row closes the gap below it; hiding only the article leaves a sliver", async () => {
    const p = await a.page(`${f}/xhome`);
    const tops = `(() => [...document.querySelectorAll('[data-testid=cellInnerDiv]')].map(r => ({ id: r.querySelector('a').getAttribute('href'), top: parseFloat(r.style.transform.replace(/[^0-9.-]/g, '')) || 0, h: r.offsetHeight })))()`;
    const before = await p.eval(tops);
    const row = "[...document.querySelectorAll('[data-testid=cellInnerDiv]')].find(r => r.querySelector('a[href=\"/nasa/status/1002\"]'))";
    const next = "[...document.querySelectorAll('[data-testid=cellInnerDiv]')].find(r => r.querySelector('a[href=\"/nasa/status/1003\"]'))";
    // Rows 1002 is zapped for this host by an earlier check, so this uses 1004 and 1005 (not zapped).
    const rowOfId = (id) => `[...document.querySelectorAll('[data-testid=cellInnerDiv]')].find(r => r.querySelector('a[href="/nasa/status/${id}"]'))`;
    const top = before.find((r) => r.id === "/nasa/status/1004").top;
    // Hide the whole row (what a zap of the row does): the next row moves up into its place.
    await p.eval(`${rowOfId(1004)}.style.display = 'none'`);
    await wait(300);
    assert.equal(await p.eval(`${rowOfId(1005)}.getBoundingClientRect().top - timeline.getBoundingClientRect().top`), top, "hiding the row closes the gap: the next row takes its top");
    await p.eval(`${rowOfId(1004)}.style.display = ''`);
    await wait(300);
    // Hide only the article inside the row: the row's divider remains, so a sliver is left and the next row stays below it.
    await p.eval(`${rowOfId(1005)}.querySelector('article').style.display = 'none'`);
    await wait(300);
    const sliver = await p.eval(`${rowOfId(1005)}.offsetHeight`);
    assert.ok(sliver > 0 && sliver <= 12, `hiding only the article leaves the row's ${sliver}px divider`);
    const top1005 = await p.eval(`${rowOfId(1005)}.getBoundingClientRect().top - timeline.getBoundingClientRect().top`);
    const top1006 = await p.eval(`${rowOfId(1006)}.getBoundingClientRect().top - timeline.getBoundingClientRect().top`);
    assert.equal(top1006 - top1005, sliver, "the row after it sits below the sliver, so the gap stays");
    await p.close();
  });

  await check("videos: a tracking parameter that changes each load is not part of the identity", async () => {
    const p = await a.page(`${f}/videos`);
    const sel = await pickSelector(p, "ytd-video-renderer");
    console.log("   videos selector:", sel);
    assert.match(sel, /a\[href\^="\/watch\?v=abc123"\]/, "matched on the path and ?v= only");
    assert.doesNotMatch(sel, /pp=|ref=/, "no tracking parameter in the selector");
    assert.equal(await count(p, sel), 1, "one renderer");
    await p.close();
  });

  await check("utility: an element whose classes are all utilities gets no class in its selector", async () => {
    const p = await a.page(`${f}/utility`);
    const sel = await pickSelector(p, "#u1");
    console.log("   utility selector:", sel);
    assert.doesNotMatch(sel, /\.(flex|fixed|shrink-0|inset-x-0|p-4|text-sm|w-full|md)|\.[a-z]+-/, "no utility class in the selector");
    assert.equal(await count(p, sel), 1, "the selector matches one element");
    await p.close();
  });

  await check("tokens: hashed CSS-module names are generated, human names are not", async () => {
    const p = await a.page(`${f}/utility`);
    const res = await p.isolated(`(() => { const g = Respray.zap._t.isGenerated; return { hashed: [g("prc-PageLayout-HeaderContent-gdFfN"), g("PageLayout-HeaderContent-gdFfN"), g("css-1dbjc4n")], human: [g("report-content"), g("Subscribe-Card"), g("feed-item"), g("security")] }; })()`);
    assert.deepEqual(res.hashed, [true, true, true], "hashed names are generated");
    assert.deepEqual(res.human, [false, false, false, false], "human names are not");
    await p.close();
  });

  await check("videos: a plain /watch?v= link is kept when the item has many id'd descendants", async () => {
    const p = await a.page(`${f}/plainwatch`);
    const sel = await p.isolated(`Respray.zap._t.thisSelector(document.querySelector("ytd-video-renderer"))`);
    console.log("   plain watch selector:", sel);
    assert.match(sel, /a\[href\^?="\/watch\?v=qa-Zu4"\]/, "the selector uses the first item's watch link");
    assert.equal(await count(p, sel), 1, "the selector matches one item");
    await p.close();
  });

  await check("feed: an article with no virtualised row is zapped as itself, not as a row", async () => {
    const p = await a.page(`${f}/feed?order=normal&build=a`);
    const sel = await p.isolated(`Respray.zap._t.thisSelector(document.querySelector('a[href="/user/status/1003"]').closest('article'))`);
    assert.doesNotMatch(sel, /cellInnerDiv/, "no row mapping on a plain list");
    assert.equal(await p.isolated(`document.querySelector(${J(sel)}).localName`), "article", "the selector is the article");
    await p.close();
  });

  await check("spa: a zap survives an in-app route change and the view coming back", async () => {
    const p = await a.page(`${f}/spa`);
    const promo = await pickSelector(p, 'section[aria-label="Promo"]');
    assert.equal(await count(p, promo), 1, "the promo selector matches one element");
    await saveZaps(a, "127.0.0.1", [{ selector: promo, label: "promo" }]);
    await p.reload(); await wait(400);
    assert.equal(await shown(p, promo), 0, "the promo is hidden on the list view");
    await p.eval("window.__marker = 'same document'"); // a full reload would clear this
    const first = await navigateAway(p, 'a[data-nav="1"]');
    assert.equal(first.moved, true, "a pushState route change happened");
    assert.equal(await p.eval("window.__marker"), "same document", "the page was not reloaded");
    assert.equal(await p.eval("location.pathname"), "/item/1", "the view is an item view");
    assert.equal(await shown(p, promo), 0, "the zap still holds on the item view");
    await goBack(p, first.from);
    assert.equal(await p.eval("document.querySelectorAll('section[aria-label=\"Promo\"]').length"), 1, "the list view re-rendered the promo");
    assert.equal(await shown(p, promo), 0, "after going back, the re-rendered promo is still hidden");
    await p.close();
  });

  // Every event type the page can listen to, counted on window and document, capture and bubble.
  const isolatedPage = async () => {
    const p = await a.page(`${f}/isolate`);
    await p.eval(`(() => { window.__seen = []; for (const t of ${J(ISOLATE_TYPES)}) for (const n of [window, document]) for (const cap of [true, false]) n.addEventListener(t, (e) => window.__seen.push(t + (e.composedPath().some(x => x.getAttribute && x.getAttribute('data-respray-ui') === 'zap') ? '@ui' : '@page')), cap); })()`);
    return p;
  };
  const seenNow = (p) => p.eval("window.__seen.slice()");
  const openMenuOnList = async (p) => {
    await startPicker(p, [{ id: "z1", kind: "this", selector: "#go", label: "go" }]);
    await wait(200);
    const at = await centre(p, "#list li:nth-child(1) button");
    await p.click(at.x, at.y);
    await wait(250);
    assert.equal((await ui(p)).menuOpen, true, "the menu opened on the list item");
    await p.eval("window.__seen = []");
  };

  // Tabs until the focused control is the one wanted (keyboard reachability); fails with what it found otherwise.
  const tabTo = async (p, want) => {
    const seenFocus = [];
    for (let i = 0; i < 12; i++) {
      const f = (await ui(p)).focused;
      if (f === want) return;
      seenFocus.push(f);
      await p.key("Tab", "Tab", 9); await wait(60);
    }
    assert.fail(`Tab never reached ${want} (focused: ${J(seenFocus)})`);
  };
  // The harness cannot send text with a key, or hold a button through a move. This sends raw input through a second CDP client on
  // the page's own target: the same route the harness uses, with the parameters it lacks.
  const cdp = async (p, steps) => {
    const url = await p.eval("location.href");
    const targets = await (await fetch(`http://127.0.0.1:${FIXTURE_PORT}/json`)).json();
    const t = targets.find((x) => x.type === "page" && x.url === url);
    assert.ok(t, "the page target for raw input");
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error("DevTools refused")); });
    let id = 0;
    const send = (method, params) => new Promise((ok) => { const i = ++id; const h = (m) => { const d = JSON.parse(m.data); if (d.id === i) { ws.removeEventListener("message", h); ok(d); } }; ws.addEventListener("message", h); ws.send(JSON.stringify({ id: i, method, params })); });
    for (const [method, params] of steps) await send(method, params);
    ws.close();
    await wait(200);
  };
  // Enter as a key with text, so Chrome activates or commits it.
  const enterKey = (p) => cdp(p, [
    ["Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }],
    ["Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }],
  ]);

  await check("isolation: no event reaches the page while the This button, the slider or a restore icon is used", async () => {
    {
      const p = await isolatedPage();
      await openMenuOnList(p);
      const u = await ui(p);
      assert.equal(await p.isolated(`Respray.zap._t.ui().hit(${u.thisBtn.x}, ${u.thisBtn.y})`), "this", "the This button is the control under the pointer");
      await p.click(u.thisBtn.x, u.thisBtn.y); await wait(200);
      assert.equal(await p.isolated("window.__zs.length"), 2, "This zap commits");
      assert.deepEqual(await seenNow(p), [], "This button: no page listener saw any event");
      await p.close();
    }
    {
      const p = await isolatedPage();
      await openMenuOnList(p);
      const u = await ui(p);
      await p.move(u.track.left + 3, u.track.y); await wait(150);
      await p.move(u.track.right - 3, u.track.y); await wait(150);
      await p.click(u.track.right - 3, u.track.y); await wait(200);
      assert.equal(await p.isolated("window.__zs.length"), 2, "the slider commits a level");
      assert.deepEqual(await seenNow(p), [], "slider drag and click: no page listener saw any event");
      await p.close();
    }
    {
      const p = await isolatedPage();
      await startPicker(p, [{ id: "z1", kind: "this", selector: "#go", label: "go" }]);
      await wait(250);
      await p.eval("window.__seen = []");
      const u = await ui(p);
      assert.equal(u.icons.length, 1, "one restore icon for the saved zap");
      await p.move(u.icons[0].x, u.icons[0].y); await wait(200);
      assert.equal(await p.eval("document.querySelectorAll('[data-respray-peek]').length") > 0, true, "hovering a restore icon peeks its element");
      await p.click(u.icons[0].x, u.icons[0].y); await wait(200);
      assert.equal(await p.isolated("window.__zs.length"), 0, "a restore icon click restores the zap");
      assert.deepEqual(await seenNow(p), [], "restore icon hover and click: no page listener saw any event");
      await p.close();
    }
  });

  await check("isolation: dragging the slider with the button held commits the level it is released on; the page sees none of it", async () => {
    const p = await isolatedPage();
    await openMenuOnList(p);
    const u = await ui(p);
    const y = u.track.y, left = u.track.left + 3, right = u.track.right - 3;
    const mouse = (type, x, buttons) => ["Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }];
    await cdp(p, [mouse("mouseMoved", left, 0), mouse("mousePressed", left, 1), mouse("mouseMoved", (left + right) / 2, 1), mouse("mouseMoved", right, 1), mouse("mouseReleased", right, 0)]);
    const zs = await p.isolated("window.__zs");
    assert.ok(Array.isArray(zs) && zs.length === 2, `the drag committed a zap (${J(zs)})`);
    assert.equal(zs[1].kind, "related", "released on the right-hand level: the related zap is committed");
    assert.deepEqual((await seenNow(p)).filter((x) => x.endsWith("@ui")), [], "the drag: no page listener saw an event aimed at the UI");
    await p.close();
  });

  await check("keyboard: arrows move the slider, and Enter commits the level; the page sees none of it", async () => {
    const p = await isolatedPage();
    await openMenuOnList(p);
    await p.key("ArrowRight", "ArrowRight", 39); await wait(150);
    assert.equal((await ui(p)).level, 1, "ArrowRight moves the slider one level");
    await p.key("ArrowLeft", "ArrowLeft", 37); await wait(150);
    assert.equal((await ui(p)).level, 0, "ArrowLeft moves it back");
    await p.key("ArrowRight", "ArrowRight", 39); await wait(150);
    await enterKey(p);
    assert.equal(await p.isolated("window.__zs.length"), 2, "Enter commits the keyboard level");
    assert.deepEqual(await seenNow(p), [], "slider keys and Enter: no page listener saw any event");
    await p.close();
  });

  await check("keyboard: the slider track is not a Tab stop (arrows and Enter are its keyboard path)", async () => {
    const p = await isolatedPage();
    await openMenuOnList(p);
    await p.key("ArrowRight", "ArrowRight", 39); await wait(150);
    assert.equal((await ui(p)).level, 1, "the slider is on the right-hand level");
    let reached = false;
    for (let i = 0; i < 12 && !reached; i++) {
      if ((await ui(p)).focused === "track") { reached = true; break; }
      await p.key("Tab", "Tab", 9); await wait(60);
    }
    // If focus ever reaches the track, Space there must commit the level in use: a keyboard click has no position and must not fall to the left end.
    assert.equal(reached, false, "Tab does not stop on the track (if this fails, add a Space check on the track: it must commit the level in use)");
    await p.close();
  });

  await check("keyboard: Tab reaches This, a restore icon and Done; Space and Enter activate them; the page sees none of it", async () => {
    {
      const p = await isolatedPage();
      await openMenuOnList(p);
      await tabTo(p, "this");
      await p.key(" ", "Space", 32); await wait(200);
      assert.equal(await p.isolated("window.__zs.length"), 2, "Space on the focused This commits");
      assert.deepEqual(await seenNow(p), [], "This by Space: no page listener saw any event");
      await p.close();
    }
    {
      const p = await isolatedPage();
      await openMenuOnList(p);
      await tabTo(p, "this");
      await enterKey(p);
      assert.equal(await p.isolated("window.__zs.length"), 2, "Enter on the focused This commits");
      assert.deepEqual(await seenNow(p), [], "This by Enter: no page listener saw any event");
      await p.close();
    }
    {
      const p = await isolatedPage();
      await startPicker(p, [{ id: "z1", kind: "this", selector: "#go", label: "go" }]);
      await wait(250);
      await p.eval("window.__seen = []");
      await tabTo(p, "icon");
      await p.key(" ", "Space", 32); await wait(200);
      assert.equal(await p.isolated("window.__zs.length"), 0, "Space on the focused restore icon restores the zap");
      assert.deepEqual(await seenNow(p), [], "restore icon by Space: no page listener saw any event");
      await p.close();
    }
    {
      const p = await isolatedPage();
      await startPicker(p);
      await wait(250);
      await p.eval("window.__seen = []");
      await tabTo(p, "done");
      await p.key(" ", "Space", 32); await wait(250);
      assert.equal(await p.isolated("window.__done || 0"), 1, "Space on the focused Done leaves picking");
      // Done removes the UI, so the browser then reports the pointer over the page: page traffic, checked separately.
      assert.deepEqual((await seenNow(p)).filter((x) => x.endsWith("@ui")), [], "Done by Space: no page listener saw an event aimed at the UI");
      await p.close();
    }
  });

  await check("isolation: synthetic contextmenu, auxclick, dblclick and touch events on the UI reach no page listener", async () => {
    // Dispatched from the isolated world on the UI host (composed, so the same path a real event takes). The page's listeners run on them.
    const p = await isolatedPage();
    await openMenuOnList(p);
    for (const type of ["contextmenu", "auxclick", "dblclick", "touchstart", "touchmove", "touchend"]) {
      await p.isolated(`document.querySelector('[data-respray-ui="zap"]').dispatchEvent(new Event(${J(type)}, { bubbles: true, composed: true, cancelable: true }))`);
    }
    await wait(150);
    assert.deepEqual((await seenNow(p)).filter((x) => x.endsWith("@ui")), [], "no UI-aimed event reached the page");
    await p.close();
  });

  await check("isolation: the editor's own keys and clicks still reach the editor (arrows, Enter, typing)", async () => {
    const p = await isolatedPage();
    await p.eval(`(() => { const d = document.createElement("div"); d.setAttribute("data-respray-ui", "editor"); d.style.cssText = "position:absolute;left:600px;top:300px;width:300px;height:80px"; d.innerHTML = '<textarea id="ed" style="width:280px;height:60px"></textarea>'; document.body.append(d); window.__ed = []; const t = d.querySelector("textarea"); t.addEventListener("keydown", (e) => window.__ed.push(e.key)); })()`);
    await openMenuOnList(p);
    const before = await ui(p);
    const at = await centre(p, "#ed");
    await p.click(at.x, at.y); await wait(150);
    await p.key("ArrowRight", "ArrowRight", 39);
    await p.key("ArrowUp", "ArrowUp", 38);
    await p.key("Enter", "Enter", 13);
    await p.key("a", "KeyA", 65);
    await wait(150);
    assert.deepEqual(await p.eval("window.__ed"), ["ArrowRight", "ArrowUp", "Enter", "a"], "the textarea received every key");
    const after = await ui(p);
    assert.equal(await p.isolated("window.__zs"), undefined, "no zap was committed from the editor");
    assert.equal(after.level, before.level, "the slider did not move");
    assert.equal(after.target, before.target, "the held target did not move");
    await p.close();
  });

  await check("isolation: a wheel aimed at our UI reaches no page listener; a wheel on the page still does", async () => {
    // The harness cannot send wheel input, so the event is dispatched from the isolated world on the UI host (composed, so it
    // travels the same path). The page's own listeners run on it exactly as they would for a real wheel.
    const p = await isolatedPage();
    await openMenuOnList(p);
    await p.isolated(`document.querySelector('[data-respray-ui="zap"]').dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, cancelable: true, deltaY: 40 }))`);
    await wait(100);
    assert.deepEqual((await seenNow(p)).filter((x) => x.endsWith("@ui")), [], "a wheel on the UI: no page listener saw it");
    await p.isolated(`document.getElementById("list").dispatchEvent(new WheelEvent("wheel", { bubbles: true, composed: true, cancelable: true, deltaY: 40 }))`);
    await wait(100);
    assert.ok((await seenNow(p)).includes("wheel@page"), "a wheel on the page reaches the page listeners");
    await p.close();
  });

  await check("isolation: the counters do count page events (control, after Done)", async () => {
    const p = await isolatedPage();
    await startPicker(p);
    await wait(200);
    await p.isolated("Respray.zap.stop()");
    await wait(150);
    await p.eval("window.__seen = []");
    const at = await centre(p, "#go");
    await p.click(at.x, at.y); await wait(200);
    const seen = await seenNow(p);
    const names = seen.map((x) => x.split("@")[0]);
    assert.ok(names.includes("click") && names.includes("pointerdown"), `the page sees its own clicks once picking ends (${seen.length} events)`);
    await p.close();
  });

  await check("default actions: a picked click does not follow a link, and arrows walk the target without scrolling", async () => {
    const p = await a.page(`${f}/handlers`);
    await startPicker(p);
    await wait(200);
    const away = await centre(p, "#away");
    await p.click(away.x, away.y); await wait(300);
    assert.equal(await p.eval("location.hash"), "", "the link did not navigate while picking (default prevented)");
    const top = await p.eval("document.scrollingElement.scrollTop");
    await p.key("ArrowDown", "ArrowDown", 40); await wait(200);
    assert.equal(await p.eval("document.scrollingElement.scrollTop"), top, "with a target held, ArrowDown walks the target and the page does not scroll");
    await p.key("Escape", "Escape", 27); await wait(150);
    await p.key("Escape", "Escape", 27); await wait(150);
    await p.close();
  });

  await check("after Done: the page gets its clicks and keys back, and the picker's listeners do nothing", async () => {
    const p = await a.page(`${f}/handlers`);
    await startPicker(p);
    await wait(200);
    await p.isolated("Respray.zap.stop()");
    await wait(150);
    const before = await p.eval("({ clicks: window.clicks || 0, docClicks: window.docClicks, winClicks: window.winClicks, winMouse: window.winMouse })");
    const at = await centre(p, "#go");
    await p.click(at.x, at.y); await wait(200);
    await p.key("x", "KeyX", 88); await wait(150);
    const after = await p.eval("({ clicks: window.clicks || 0, docClicks: window.docClicks, winClicks: window.winClicks, winMouse: window.winMouse, keyHits: window.keyHits })");
    assert.equal(after.clicks, before.clicks + 1, "the button's onclick runs after picking ends");
    assert.equal(after.docClicks, before.docClicks + 1, "document capture sees the click after picking ends");
    assert.equal(after.winClicks, before.winClicks + 1, "window capture sees the click after picking ends");
    assert.equal(after.winMouse, before.winMouse + 1, "window capture sees mousedown after picking ends");
    assert.equal(after.keyHits, 1, "a plain keydown reaches a page listener while not picking");
    assert.equal(await p.isolated("Respray.zap.active"), false, "picking is off");
    await p.close();
  });

  await check("targets: a transparent layer is skipped; html, body and empty space are never picked", async () => {
    const p = await a.page(`${f}/overlay`);
    // hold.js hides html until content.js releases it. Hidden elements are not hit-tested, so picking must wait for the release.
    await until(() => p.eval("!document.querySelector('style[data-respray-ui=\"hold\"]')"), "the anti-flash hold is released on a resprayed page", 8000);
    const at = await centre(p, "#under");
    const picked = await p.isolated(`(() => { const h = Respray.zap._t.pickAt(${at.x}, ${at.y}); return h ? h.id : null; })()`);
    assert.equal(picked, "under", "the button under the layer is picked, not the layer");
    const empty = await p.isolated("Respray.zap._t.pickAt(400, 400)");
    assert.equal(empty, null, "empty space (body) gives no target");
    await p.close();
  });

  await check("many zaps: the bar lists every restore icon and scrolls them sideways", async () => {
    const p = await a.page(`${f}/hashed`);
    const many = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, kind: "this", selector: `#nothing-${i}`, label: `item ${i}` }));
    await startPicker(p, many);
    await wait(250);
    const u = await ui(p);
    assert.equal(u.icons.length, 40, "one restore icon per zap");
    assert.equal(u.iconsScroll, true, "the row scrolls horizontally when it is too long");
    await p.key("Escape", "Escape", 27); await wait(200);
    await p.close();
  });

  await check("focus: Escape reaches the picker right after start, even with page focus", async () => {
    const p = await a.page(`${f}/hashed`);
    await p.eval("document.querySelector('a[href=\"/home\"]').focus()");
    await startPicker(p);
    await wait(200);
    await p.key("Escape", "Escape", 27); await wait(200);
    assert.equal(await active(p), false, "Escape reached the picker");
    await p.close();
  });

  await check("lifecycle: stop is idempotent and never calls onDone", async () => {
    const p = await a.page(`${f}/hashed`);
    await p.isolated(`(() => { window.__done = 0; const o = { host: "x", zaps: [], onChange() {}, onDone() { window.__done++; } }; Respray.zap.start(o); Respray.zap.start(o); Respray.zap.stop(); Respray.zap.stop(); })()`);
    assert.equal(await active(p), false);
    assert.equal(await p.isolated("window.__done"), 0, "stop did not call onDone");
    // content.js keeps its own style sheet under data-respray-ui="style", and hold.js its anti-flash sheet "hold"; neither is zap's to remove.
    const left = await p.isolated("[...document.querySelectorAll('[data-respray-ui]')].filter(n => !['style', 'hold'].includes(n.getAttribute('data-respray-ui'))).map(n => n.outerHTML.slice(0, 160))");
    assert.deepEqual(left, [], `no UI left behind: ${J(left)}`);
    await p.close();
  });

  await check("specificity: a zap beats the page's own !important", async () => {
    const p = await a.page(`${f}/hashed`);
    await p.eval("(() => { const s = document.createElement('style'); s.textContent = 'button { display: inline-block !important; }'; document.head.append(s); })()");
    await saveZaps(a, "127.0.0.1", [{ selector: 'button[aria-label="Notifications"]' }]);
    await until(async () => (await shown(p, 'button[aria-label="Notifications"]')) === 0, "the zap wins against the page's !important");
    await p.close();
  });
};

const run = async () => {
  const fixtures = await serve({
    "/hashed": HASHED,
    "/feed": FEED,
    "/strict": STRICT,
    "/shadow": SHADOW,
    "/handlers": HANDLERS,
    "/overlay": OVERLAY,
    "/xhome": XHOME,
    "/spa": SPA,
    "/videos": VIDEOS,
    "/plainwatch": PLAIN_WATCH,
    "/isolate": ISOLATE,
    "/utility": UTILITY,
  }, { csp: "default-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'" });
  const strict = await serve({ "/": STRICT }, { csp: "default-src 'self'; script-src 'none'" });
  const a = await launch({ name: "zap", port: 9401 });
  try {
    await fixtureChecks(a, fixtures.url, strict.url);
  } finally {
    await a.quit();
    fixtures.close();
    strict.close();
  }
  if (SITES) await realSites();
};

// ---- real public pages -------------------------------------------------------------------------------------
// Per-site zap targets: a page query for each element to zap, and a label. Filled in after exploring each page.
// js: an expression that returns the element to zap, run in the isolated world. kind "related" picks the first broader level.
const SITE_PLAN = {
  "x.com": {
    url: "https://x.com/nasa", host: "x.com", antiFlash: true, navigate: ['a[href="/NASA/media"]', 'article a[href*="/status/"]:has(time)'],
    picks: [
      { label: "first post", js: "document.querySelector('article')" },
      { label: "X logo link", js: "document.querySelector('a[href=\"/\"]')" },
      { label: "cookie sheet (the outer box around the consent buttons)", js: "(() => { const b = [...document.querySelectorAll('button')].find(x => /Refuse non-essential/.test(x.textContent)); let d = b; while (d && d.parentElement && !(d.getBoundingClientRect().width >= innerWidth * 0.9 && d.getBoundingClientRect().height > 150)) d = d.parentElement; return d; })()" },
    ],
  },
  "youtube.com": {
    // The logged-out home page shows no feed behind its consent layer, so use the public search results page.
    url: "https://www.youtube.com/results?search_query=nasa", host: "www.youtube.com", navigate: ['a#video-title[href^="/watch"]'],
    picks: [
      { label: "first search result", js: "document.querySelector('ytd-video-renderer')", expect: /a\[href\^?="\/(watch\?v=|shorts\/)/ }, // a video or a Short: the item is identified by its link, not its position
      { label: "all search results like this one (related)", js: "document.querySelector('ytd-video-renderer')", kind: "related" },
      { label: "guide menu button", js: "document.querySelector('#guide-button') || document.querySelector('button[aria-label*=\"Guide\"]')" },
    ],
  },
  // A single-page app with no consent wall for a logged-out visitor: the Issues tab changes the path in the same document.
  "github.com": {
    url: "https://github.com/microsoft/vscode", host: "github.com", navigate: ['a[href="/microsoft/vscode/issues"]'],
    picks: [
      { label: "security tab", js: "document.querySelector('a[href=\"/microsoft/vscode/security\"]')" },
      { label: "forks link", js: "document.querySelector('a[href=\"/microsoft/vscode/forks\"]')" },
    ],
  },
  "reddit.com": { url: "https://www.reddit.com/", host: "www.reddit.com", picks: [], blocked: "Reddit shows a 'Prove your humanity' challenge; not worked around" },
  "bbc.com": {
    url: "https://www.bbc.co.uk/", host: "bbc.co.uk",
    picks: [
      { label: "news promo card", js: "document.querySelector('[data-testid=promo]')" },
      { label: "all promo cards like this one (related)", js: "document.querySelector('[data-testid=promo]')", kind: "related" },
      { label: "sport nav link", js: "document.querySelector('#global-navigation a[href=\"https://www.bbc.co.uk/sport\"]')" },
    ],
  },
  "amazon.co.uk": {
    url: "https://www.amazon.co.uk/", host: "www.amazon.co.uk",
    picks: [
      { label: "shortcut link", js: "document.querySelector('#nav-xshop a')" },
      { label: "account link", js: "document.querySelector('a[href^=\"/gp/css/homepage.html\"]')" },
    ],
  },
};

// A link's identity: host, path and the query params that name content. Tracking and session params change on every load.
// Same-host links only (consent and sign-in redirects change on every load). Session and tracking params are dropped.
const LINK_KEY = `const host = (h) => h.replace(/^www\\./, ""); const key = (raw) => { try { const u = new URL(raw, location.href); if (host(u.hostname) !== host(location.hostname)) return null; const keep = [...u.searchParams].filter(([k]) => !/^(pd_|pf_|ref|content-id|_encoding|bubble|ishaul|hul_|utm_|sr$|s$|ie$|tag$|continue|passive|uilel|service$|hl$|app$|action|next$)/i.test(k)).sort(); return u.pathname + (keep.length ? "?" + keep.map(([k, v]) => k + "=" + v).join("&") : ""); } catch { return null; } };`;
// Links the page shows (visible anchors).
const visibleLinks = (p) => p.eval(`(() => { ${LINK_KEY} return [...new Set([...document.querySelectorAll('a[href]')].filter(a => { const r = a.getBoundingClientRect(); return r.width && r.height && getComputedStyle(a).display !== 'none'; }).map(a => key(a.getAttribute('href'))).filter(Boolean))]; })()`);
// Every same-host link in the DOM, shown or not.
const domLinks = (p) => p.eval(`(() => { ${LINK_KEY} return [...new Set([...document.querySelectorAll('a[href]')].map(a => key(a.getAttribute('href'))).filter(Boolean))]; })()`);
// Links inside (or being) the zapped elements.
const linksWithin = (p, selectors) => p.eval(`(() => { ${LINK_KEY} return [...new Set(${J(selectors)}.flatMap(s => [...document.querySelectorAll(s)]).flatMap(e => [e, ...e.querySelectorAll('*')]).filter(e => e.localName === 'a' && e.hasAttribute('href')).map(a => key(a.getAttribute('href'))).filter(Boolean))]; })()`);

// Flash sampler: runs in the page's own world before any page script, on every frame until 3 seconds.
// It records how many frames show a zapped element, so a flash shows up as visible frames before the zap lands.
const flashSource = (selectors) => `(() => {
  const sels = ${J(selectors)};
  // painted: a zapped element is laid out AND the page is not hidden by hold.js (html visibility hidden = not painted).
  // layoutVisible: a zapped element is laid out at all, painted or not. hold: the anti-flash sheet is in place.
  window.__flash = { frames: 0, visibleFrames: 0, layoutVisibleFrames: 0, holdFrames: 0, firstVisible: null, firstLayoutVisible: null, samples: [], start: performance.now() };
  const sample = () => {
    const f = window.__flash;
    let vis = 0, total = 0;
    for (const s of sels) for (const e of document.querySelectorAll(s)) { total++; if (e.isConnected && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0) vis++; }
    const hold = !!document.querySelector('style[data-respray-ui="hold"]');
    const painted = vis && getComputedStyle(document.documentElement).visibility !== 'hidden';
    f.frames++;
    if (hold) f.holdFrames++;
    if (vis) { f.layoutVisibleFrames++; if (f.firstLayoutVisible === null) f.firstLayoutVisible = Math.round(performance.now() - f.start); }
    if (painted) { f.visibleFrames++; if (f.firstVisible === null) f.firstVisible = Math.round(performance.now() - f.start); }
    if (f.samples.length < 200 && (f.samples.length === 0 || f.samples[f.samples.length - 1].vis !== vis || f.samples[f.samples.length - 1].total !== total)) f.samples.push({ t: Math.round(performance.now() - f.start), vis, total, ready: document.readyState });
    if (performance.now() - f.start < 3000) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
})();`;

// In-app navigation helpers: a real mouse click on the first visible match, then whether the path changed.
const visibleCentre = async (p, sel) => {
  // Scroll the first rendered match into view, so the real click lands on it.
  const found = await p.eval(`(() => { const e = [...document.querySelectorAll(${J(sel)})].find(n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).display !== "none"; }); if (!e) return false; e.scrollIntoView({ block: "center" }); return true; })()`);
  if (!found) return null;
  await wait(400);
  return p.eval(`(() => { const e = [...document.querySelectorAll(${J(sel)})].find(n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
};
const navigateAway = async (p, sel) => {
  const from = await p.eval("location.pathname");
  const at = await visibleCentre(p, sel);
  if (!at) return { from, moved: null };
  await p.click(at.x, at.y);
  let moved = true;
  try { await until(async () => (await p.eval("location.pathname")) !== from, "no navigation", 10000); } catch { moved = false; }
  return { from, moved };
};
const goBack = async (p, from) => {
  await p.eval("history.back()");
  await until(async () => (await p.eval("location.pathname")) === from, "history.back did not return", 10000);
  await wait(3000);
};

const realSites = async () => {
  const a = await launch({ name: "zap-sites", port: 9414 });
  try {
    for (const [name, site] of Object.entries(SITE_PLAN)) {
      if (site.blocked) {
        results.push(["BLOCKED", `real: ${name}`, site.blocked]);
        console.log("BLOCKED", name, "::", site.blocked);
        continue;
      }
      await check(`real: ${name}`, async () => {
        const p = await a.page(site.url);
        await wait(5000);
        const first = await visibleLinks(p);
        // Two unzapped loads. Only links both show count as stable, so lazy-loaded noise is not blamed on the zap.
        await p.reload();
        await wait(5000);
        console.log(`   ${name}: ${await p.eval("location.href")} "${await p.eval("document.title")}"`);
        await p.shot(join(SHOTS, `${name}-before.png`));
        const second = await visibleLinks(p);
        const before = first.filter((h) => second.includes(h));
        console.log(`   ${name} baseline: ${first.length} and ${second.length} same-host links per load, ${before.length} in both`);
        const zaps = [];
        for (const pick of site.picks) {
          const found = await p.isolated(`!!(${pick.js})`);
          // Consent sheets and promos can arrive after the load, so wait for the target a while before failing.
          await until(() => p.isolated(`!!(${pick.js})`), `${pick.label}: the element is on the page`, 20000).catch(() => {});
          assert.ok(await p.isolated(`!!(${pick.js})`), `${pick.label}: the element is on the page (isolated ${await p.isolated("document.querySelectorAll('article').length")} articles, page ${await p.eval("document.querySelectorAll('article').length")}, url ${await p.eval("location.href")})`);
          const selector = await p.isolated(pick.kind === "related"
            ? `(() => { const el = ${pick.js}; const lv = Respray.zap._t.levelsFor(el); return lv.length > 1 ? lv[1].sel : lv[0].sel; })()`
            : `Respray.zap._t.thisSelector(${pick.js})`);
          const matches = await count(p, selector);
          console.log(`   ${name} [${pick.label}] ${selector} -> ${matches} match(es)`);
          assert.ok(matches >= 1, `${pick.label}: the selector matches`);
          if (pick.expect) assert.match(selector, pick.expect, `${pick.label}: the selector keeps its identifying link, not a position`);
          zaps.push({ selector, label: pick.label, kind: pick.kind || "this" });
        }
        const zapped = await linksWithin(p, zaps.map((z) => z.selector));
        // Anti-flash sampler (x.com). It runs in the page world on the next load, before any page script.
        const flashing = Boolean(site.antiFlash);
        if (flashing) {
          await p.send("Page.enable");
          await p.send("Page.addScriptToEvaluateOnNewDocument", { source: flashSource(zaps.map((z) => z.selector)) });
        }
        // Control: each in-app route on the unzapped page. A route that does not work here cannot be blamed on zaps.
        const control = {};
        for (const sel of site.navigate ?? []) {
          const r = await navigateAway(p, sel);
          control[sel] = r.moved;
          if (r.moved) await goBack(p, r.from);
        }
        if (site.navigate) console.log(`   ${name} unzapped in-app routes:`, J(control));
        await saveZaps(a, site.host, zaps);
        await p.reload();
        await wait(3000);
        for (const z of zaps) await until(async () => (await shown(p, z.selector)) === 0, `${z.label} hidden after reload`, 20000);
        if (flashing) {
          const flash = await p.eval("window.__flash");
          console.log(`   ${name} anti-flash: ${flash.frames} frames sampled; painted with a zapped element: ${flash.visibleFrames} (first at ${flash.firstVisible} ms); laid out with a zapped element: ${flash.layoutVisibleFrames} (first at ${flash.firstLayoutVisible} ms); hold sheet present in ${flash.holdFrames} frames`);
          console.log(`   ${name} anti-flash samples:`, J(flash.samples.slice(0, 12)));
          writeFileSync(join(SCRATCH, `${name}-flash.json`), J(flash, null, 1));
        }
        const after = await visibleLinks(p);
        const inDom = await domLinks(p);
        const gone = [...new Set(before)].filter((href) => !after.includes(href));
        console.log(`   ${name}: ${gone.length} visible links gone; ${gone.filter((h) => !zapped.includes(h)).length} of them outside the zapped elements`, J(gone.slice(0, 10)));
        // Outside the zaps, a link that is still in the DOM but not shown is what a zap side effect would look like.
        // A link that left the DOM is the page rotating its own content (promos, carousels), reported but not failed.
        const outside = gone.filter((h) => !zapped.includes(h));
        const hidden = outside.filter((h) => inDom.includes(h));
        const removed = outside.filter((h) => !inDom.includes(h));
        if (removed.length) console.log(`   ${name}: page variance, ${removed.length} outside links left the DOM by themselves`, J(removed.slice(0, 5)));
        // For each hidden link: the nearest ancestor that is not shown, and which zap (if any) it matches.
        const why = hidden.length ? await p.eval(`(() => { const want = ${J(hidden)}; const keyOf = (raw) => { try { const u = new URL(raw, location.href); return u.pathname + u.search; } catch { return raw; } }; const out = []; for (const a of document.querySelectorAll("a[href]")) { const k = keyOf(a.getAttribute("href")); if (!want.some(w => k.startsWith(w.split("?")[0]) && k.split("?")[0] === w.split("?")[0])) continue; let n = a; while (n && getComputedStyle(n).display !== "none") n = n.parentElement; out.push({ href: a.getAttribute("href").slice(0, 60), hiddenAncestor: n ? n.localName + (n.id ? "#" + n.id : "") + " " + String(n.className).slice(0, 60) : null, rect: a.getBoundingClientRect().width }); } return out.slice(0, 4); })()`) : [];
        assert.deepEqual(hidden, [], `links hidden outside the zapped elements (still in the DOM): ${J(why)}`);
        if (site.navigate) {
          // With zaps applied: the first route that works unzapped must still work, and the zaps must hold after going back.
          let done = false;
          for (const sel of site.navigate) {
            await p.eval("window.__resprayMarker = 'same document'"); // a full reload would clear this
            let r = await navigateAway(p, sel);
            // The route is flaky on logged-out x.com (the unzapped control moved on some loads only), so one retry before deciding.
            if (r.moved === false && control[sel]) r = await navigateAway(p, sel);
            if (r.moved === null) continue;
            if (r.moved) {
              const sameDocument = (await p.eval("window.__resprayMarker")) === "same document";
              if (!sameDocument) throw new Error(`${sel} reloaded the page; that is not in-app navigation`);
              console.log(`   ${name}: in-app navigation via ${sel} from ${r.from} (same document)`);
              await goBack(p, r.from);
              for (const z of zaps) await until(async () => (await shown(p, z.selector)) === 0, `${z.label} still hidden after in-app navigation`, 20000);
              done = true;
              break;
            }
            if (control[sel]) {
              // The click point decides: if the page's own link is under it, the route really failed with zaps applied.
              // If an overlay of the logged-out page is on top, the result says nothing about the zaps.
              const at = await visibleCentre(p, sel);
              const covered = at ? await p.eval(`(() => { const a = document.querySelector(${J(sel)}); const e = document.elementFromPoint(${at.x}, ${at.y}); return !!e && !(a && a.contains(e)); })()`) : true;
              if (covered) {
                results.push(["BLOCKED", `${name}: in-app navigation`, `${sel} is covered by a logged-out overlay at the click point with zaps applied; the unzapped control navigated, so this is inconclusive, not a zap failure`]);
                console.log(`BLOCKED ${name}: in-app navigation covered by an overlay (inconclusive)`);
                done = true;
                break;
              }
              throw new Error(`in-app route ${sel} works unzapped but not with zaps applied (uncovered, path ${await p.eval("location.pathname")})`);
            }
          }
          if (!done) {
            const tried = Object.keys(control).filter((s) => control[s] === false);
            results.push(["BLOCKED", `${name}: in-app navigation`, `no in-app route moves a logged-out visitor, with or without zaps (${tried.join(" ; ")}); not signed in, not worked around`]);
            console.log(`BLOCKED ${name}: in-app navigation (no route moves logged out, unzapped control agrees)`);
          }
        }
        await p.shot(join(SHOTS, `${name}-after.png`));
        await p.close();
      });
    }
  } finally {
    await a.quit();
  }
};

await run();
const failed = results.filter((r) => r[0] === "FAIL");
const blocked = results.filter((r) => r[0] === "BLOCKED");
writeFileSync(join(SCRATCH, "zap-results.json"), J(results, null, 1));
console.log(`\n${results.length - failed.length - blocked.length}/${results.length - blocked.length} passed, ${blocked.length} blocked (not worked around)`);
for (const f of failed) console.log("FAILED:", f[1], "::", f[2]);
process.exitCode = failed.length ? 1 : 0;
