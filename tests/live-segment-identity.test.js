"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "..", "webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"),
  "utf8"
).replace(/\r\n/g, "\n");
const cut = (name) => {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing " + name);
  return source.slice(start, source.indexOf("\n}\n", start) + 3);
};
const rewrite = new Function(
  "hlsChildUrl", "Buffer",
  cut("fromBase64Url") + cut("segmentIds") + cut("skipSourceGaps") +
    cut("rewriteHlsManifest") + "return rewriteHlsManifest;"
)(
  (token, base, uri) =>
    "http://127.0.0.1:1/hls/" + "a".repeat(24) + "/" +
    Buffer.from(new URL(uri, base).toString()).toString("base64url"),
  Buffer
);

const playlist = (first, query, host) => {
  let text = "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:" + (first + (host ? 40 : 0)) + "\n";
  for (let i = first; i < first + 6; i++)
    text += "#EXTINF:5,\n" + (host || "http://a.test") + "/live/" + i + ".ts" + (query ? "?" + query : "") + "\n";
  return text;
};
const feed = () => {
  const state = { isLive: true };
  return (text) =>
    Number(/SEQUENCE:(\d+)/.exec(rewrite(text, "t", "http://a.test/m.m3u8", false, false, state))[1]);
};

test("a new signature on every refresh does not turn old segments into new ones", () => {
  const next = feed();
  assert.equal(next(playlist(100, "Expires=1&Signature=aa")), 100);
  assert.equal(next(playlist(100, "Expires=2&Signature=bb")), 100);
  assert.equal(next(playlist(101, "Expires=3&Signature=cc")), 101);
});

test("the same segments on another server keep their numbers", () => {
  const next = feed();
  assert.equal(next(playlist(100)), 100);
  assert.equal(next(playlist(101, "Expires=2&Signature=bb", "http://b.test")), 101);
  assert.equal(next(playlist(102)), 102);
});

test("a server slightly behind does not push its older segment to the end", () => {
  const next = feed();
  assert.equal(next(playlist(100)), 100);
  assert.equal(next(playlist(99, "", "http://b.test")), 99);
  assert.equal(next(playlist(101)), 101);
});

test("addresses that only differ in the query are still different segments", () => {
  const next = feed();
  const list = (first) => {
    let text = "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:" + first + "\n";
    for (let i = first; i < first + 4; i++) text += "#EXTINF:5,\nhttp://a.test/seg.ts?token=x&n=" + i + "\n";
    return text;
  };
  assert.equal(next(list(10)), 10);
  assert.equal(next(list(11)), 11);
  assert.equal(next(list(13)), 13);
});
