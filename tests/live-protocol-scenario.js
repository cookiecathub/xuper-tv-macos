"use strict";
/* A CDN that only speaks HTTP drops one connection. The proxy tries HTTPS once,
   but it must go back to HTTP when HTTPS does not work. Runs in its own process
   because proxy.start keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const service = path.join(
  __dirname,
  "..",
  "webos/services/com.webosflux.xuptertv.fidelity.service"
);
const dnsx = require(path.join(service, "dnsx.js"));
const proxy = require(path.join(service, "proxy.js"));
dnsx.cached = (host) => (/\.test$/.test(host) ? { ips: ["127.0.0.1"] } : null);
dnsx.resolve = (host, cb) => cb(null, { ips: ["127.0.0.1"] });

/* HTTPS reaches the same fake CDN, tagged with a header. */
https.request = (options, cb) =>
  http.request(
    Object.assign({}, options, {
      agent: false,
      headers: Object.assign({ "x-tls": "1" }, options.headers),
    }),
    cb
  );

let seq = 100;
let up = { http: true, https: false };
let hits = { http: 0, https: 0 };
let agent = "";
let dropNext = false;
let backupHits = 0;
const cdn = http.createServer((req, res) => {
  const kind = req.headers["x-tls"] ? "https" : "http";
  hits[kind]++;
  if (/^\/backup\//.test(req.url)) backupHits++;
  if (dropNext && kind === "http") {
    dropNext = false;
    return req.socket.destroy();
  }
  if (up.main === false && /^\/live\//.test(req.url)) return req.socket.destroy();
  if (!up[kind]) return req.socket.destroy();
  if (/\.ts$/.test(req.url)) {
    agent = req.url;
    res.writeHead(200, { "Content-Type": "video/mp2t" });
    return res.end("segment");
  }
  seq++;
  let text = "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:" + seq + "\n";
  for (let i = 0; i < 6; i++) text += "#EXTINF:5,\nseg" + (seq + i) + ".ts\n";
  res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
  res.end(text);
});
const get = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
const sequence = (r) => Number(/SEQUENCE:(\d+)/.exec(r.body)[1]);

cdn.listen(0, "127.0.0.1", () =>
  proxy.start(async () => {
    try {
      const base = "http://cdn.test:" + cdn.address().port + "/live/";
      const open = (name, tsExt) =>
        proxy.baseUrl() + "/media/" +
        proxy.add(base + name, {}, 0, "127.0.0.1", [], true, false, null, tsExt) +
        "/stream.m3u8";

      // A single drop is retried on the same server. Moving to the backup and
      // back would make the sequence go backwards and freeze the player.
      const root = "http://cdn.test:" + cdn.address().port;
      const main = proxy.baseUrl() + "/media/" +
        proxy.add(root + "/live/m.m3u8", {}, 0, "127.0.0.1", [root + "/backup/m.m3u8"], true) +
        "/stream.m3u8";
      let previous = sequence(await get(main));
      dropNext = true;
      for (let i = 0; i < 3; i++) {
        const next = sequence(await get(main));
        assert.ok(next > previous, "sequence " + previous + " -> " + next);
        previous = next;
      }
      assert.equal(backupHits, 0);

      // The backup is still used when the main server is really down.
      up = { http: true, https: false, main: false };
      await get(main);
      assert.ok(backupHits > 0);
      up = { http: true, https: false };

      // One dropped connection on an HTTP only CDN.
      let url = open("a.m3u8");
      const first = sequence(await get(url));
      up = { http: false, https: false };
      assert.equal(sequence(await get(url)), first, "the last playlist is held");
      up = { http: true, https: false };
      assert.ok(sequence(await get(url)) > first, "playback resumes over HTTP");

      // Both protocols down: only the first failure pays for every attempt.
      up = { http: false, https: false };
      await get(url);
      hits = { http: 0, https: 0 };
      await get(url);
      assert.deepEqual(hits, { http: 1, https: 0 });

      // HTTP blocked by the operator: HTTPS is used and kept.
      url = open("b.m3u8");
      up = { http: false, https: true };
      const blocked = sequence(await get(url));
      hits = { http: 0, https: 0 };
      assert.ok(sequence(await get(url)) > blocked);
      assert.deepEqual(hits, { http: 0, https: 1 });

      // HTTPS stops working later: HTTP is tried again.
      up = { http: true, https: false };
      const before = sequence(await get(url));
      assert.ok(sequence(await get(url)) > before);

      // Segment addresses are unchanged unless the TV asks for the suffix.
      up = { http: true, https: true };
      const child = (r) => /^http.*\/hls\/.*$/m.exec(r.body)[0];
      const plain = child(await get(open("c.m3u8")));
      assert.doesNotMatch(plain, /\.ts$/);
      const suffixed = child(await get(open("d.m3u8", true)));
      assert.match(suffixed, /\/hls\/[a-f0-9]{24}\/[\w-]+\.ts$/);
      for (const address of [plain, suffixed]) {
        agent = "";
        const segment = await get(address);
        assert.equal(segment.status, 200);
        assert.equal(segment.body, "segment");
        assert.match(agent, /^\/live\/seg\d+\.ts$/);
      }
      process.exit(0);
    } catch (error) {
      console.error(error);
      process.exit(1);
    }
  })
);
