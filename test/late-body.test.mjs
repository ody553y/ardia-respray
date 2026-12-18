// A page whose <body> is parsed late. On a fast reload the saved respray is read before the body exists, and the colour engine
// used to stop halfway there: style sheets were recoloured, inline colours (X paints <body> inline) were not.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { launch, wait } from "./harness.mjs";

const server = await new Promise((done) => {
  const s = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.write(`<!doctype html><html><head><title>late</title><style>.col{background:#000;color:#fff;height:200px}</style></head>${" ".repeat(4096)}`);
    setTimeout(() => res.end(`<body style="margin:0;background-color: rgb(0, 0, 0); color: rgb(231, 233, 234)"><div class=col id=col>column</div><div id=inl style="background-color: rgb(0, 0, 0); height:100px">inline</div></body></html>`), 1500);
  }).listen(0, "127.0.0.1", () => done(s));
});
const a = await launch({ name: "latebody", port: 9474 });
let bad = 0;
try {
  const w = await a.worker();
  await w.eval(`(async()=>{const b=Respray.blank('127.0.0.1','dark tint');Object.assign(b,{saturation:2,color:{ax:0.671,ay:0.631,x:0.744,y:0.412}});await putRespray(b);await sync();})()`);
  const p = await a.page(`http://127.0.0.1:${server.address().port}/`);
  const warnings = [];
  await p.send("Runtime.enable");
  p.on((m) => { if (m.method === "Runtime.consoleAPICalled" && /Respray/.test(JSON.stringify(m.params.args))) warnings.push(m.params.args.map((x) => x.value ?? x.description).join(" ")); });
  for (let i = 1; i <= 3; i++) {
    await p.reload(); await wait(2500);
    const look = JSON.parse(await p.eval(`JSON.stringify({ body: getComputedStyle(document.body).backgroundColor, col: getComputedStyle(col).backgroundColor, inl: getComputedStyle(inl).backgroundColor })`));
    try {
      assert.notEqual(look.col, "rgb(0, 0, 0)", "the style sheet colour is recoloured");
      assert.equal(look.body, look.col, "<body>'s inline colour is recoloured like the style sheet's");
      assert.equal(look.inl, look.col, "an inline colour in the page is recoloured too");
      console.log("ok   reload", i, look.col);
    } catch (error) { bad++; console.log("FAIL reload", i, "-", error.message, JSON.stringify(look)); }
  }
  if (warnings.length) { bad++; console.log("FAIL warnings:", warnings.map((x) => x.split("\n")[0])); } else console.log("ok   no warnings");
} finally { await a.quit(); server.close(); }
console.log(bad ? `${bad} failed` : "late body: all good");
process.exit(bad ? 1 : 0);
