"use strict";
/* Serves one live segment through the real proxy while the CDN cuts, freezes or
   refuses it halfway. */
const http = require("node:http");
const path = require("node:path");
const print = console.log;
console.log = () => {};
const proxy = require(path.join(__dirname,
  "../webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"));
const body = Buffer.alloc(300000);
for (let i = 0; i < body.length; i++) body[i] = (i * 31 + (i >> 8)) & 255;
let plan = [], ranges = [];
const cdn = http.createServer((q, r) => {
  if (/m3u8/.test(q.url)) {
    r.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
    return r.end("#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:5,\nseg1.ts\n" + (/vod/.test(q.url) ? "#EXT-X-ENDLIST\n" : ""));
  }
  const step = plan.shift() || "ok";
  ranges.push(q.headers.range || "");
  if (step === "silent") return;
  if (step === "slow") return void setTimeout(() => { r.writeHead(200, { "Content-Type": "video/mp2t", "Content-Length": body.length }); r.end(body); }, 3200);
  if (step === "refuse") return r.writeHead(503), r.end("down");
  const m = /bytes=(\d+)-(\d*)/.exec(step === "norange" ? "" : q.headers.range || "");
  const from = m ? Number(m[1]) : 0, to = m && m[2] ? Number(m[2]) : body.length - 1;
  const part = body.subarray(from, to + 1);
  const head = { "Content-Type": "video/mp2t", "Content-Length": part.length };
  if (m) head["Content-Range"] = "bytes " + from + "-" + to + "/" + body.length;
  r.writeHead(m ? 206 : 200, head);
  if (step === "ok" || step === "norange") return r.end(part);
  r.write(part.subarray(0, 100000), () => {
    if (step === "cut") setTimeout(() => q.socket.destroy(), 50);
  });
});
const get = (url, headers, limit) => new Promise((resolve) => {
  const chunks = [], t0 = Date.now();
  let settled = false, status = 0;
  const done = (how) => {
    if (settled) return;
    settled = true;
    const got = Buffer.concat(chunks);
    resolve({ status, how, len: got.length, ms: Date.now() - t0, got });
  };
  const q = http.get(url, { headers: headers || {}, agent: false }, (r) => {
    status = r.statusCode;
    r.on("data", (d) => chunks.push(d));
    r.on("end", () => done("end"));
    r.on("error", () => done("closed"));
  });
  q.on("error", () => done("closed"));
  setTimeout(() => { done("hung"); q.destroy(); }, limit || 9000);
});
cdn.listen(0, "127.0.0.1", () => {
  const base = "http://127.0.0.1:" + cdn.address().port;
  proxy.start(async () => {
    const out = {};
    const run = async (name, steps, live, headers) => {
      const token = proxy.add(base + (live ? "/live.m3u8" : "/vod.m3u8"), {}, 0, "", [], live, false, null);
      const list = await get(proxy.baseUrl() + "/media/" + token + "/stream.m3u8");
      const seg = /^(?:https?:\/\/[^/\s]+)?(\/hls\/\S+)$/m.exec(String(list.got))[1];
      plan = steps.slice(); ranges = [];
      const before = proxy.stats().resumed || 0;
      const r = await get(proxy.baseUrl() + seg, headers);
      const from = headers ? 50000 : 0;
      out[name] = { status: r.status, how: r.how, len: r.len, ms: r.ms, ranges,
        whole: r.got.equals(body.subarray(from)), prefix: r.got.equals(body.subarray(from, from + r.len)),
        resumed: (proxy.stats().resumed || 0) - before };
    };
    await run("ok", ["ok"], true);
    await run("cut", ["cut", "ok"], true);
    await run("cut twice", ["cut", "cut", "ok"], true);
    await run("player range", ["cut", "ok"], true, { Range: "bytes=50000-" });
    await run("no range support", ["cut", "norange"], true);
    await run("frozen", ["freeze", "ok"], true);
    await run("refused once", ["cut", "refuse", "ok"], true);
    await run("dead", ["cut", "refuse", "refuse", "refuse", "refuse", "refuse"], true);
    await run("silent", ["silent", "ok"], true);
    await run("silent twice", ["silent", "silent", "ok"], true);
    await run("slow server", ["slow", "silent"], true);
    await run("late then cut", ["silent", "cut", "ok"], true);
    await run("slow movie", ["slow", "ok"], false);
    print(JSON.stringify(out));
    process.exit(0);
  });
});
