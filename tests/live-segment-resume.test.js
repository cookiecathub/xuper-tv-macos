"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const out = JSON.parse(execFileSync(process.execPath,
  ["--no-deprecation", "--no-warnings", path.join(__dirname, "live-segment-resume-scenario.js")], { encoding: "utf8", timeout: 90000 }));

test("a healthy live segment is delivered once and untouched", () => {
  assert.deepEqual([out.ok.status, out.ok.whole, out.ok.ranges.length, out.ok.resumed], [200, true, 1, 0]);
});
test("a segment cut halfway continues from the missing byte", () => {
  assert.ok(out.cut.whole, JSON.stringify(out.cut));
  assert.deepEqual(out.cut.ranges, ["", "bytes=100000-299999"]);
  assert.equal(out.cut.resumed, 1);
  assert.ok(out["cut twice"].whole);
  assert.equal(out["cut twice"].ranges[2], "bytes=200000-299999");
});
test("the range asked by the player is kept when continuing", () => {
  const r = out["player range"];
  assert.equal(r.status, 206);
  assert.ok(r.whole, JSON.stringify(r));
  assert.equal(r.ranges[1], "bytes=150000-299999");
});
test("a CDN that ignores ranges never repeats bytes to the TV", () => {
  assert.ok(out["no range support"].whole, JSON.stringify(out["no range support"]));
});
test("a segment that stops arriving is continued within seconds", () => {
  assert.ok(out.frozen.whole, JSON.stringify(out.frozen));
  assert.ok(out.frozen.ms < 6500, out.frozen.ms + " ms");
});
test("one refused continuation is retried", () => {
  assert.ok(out["refused once"].whole, JSON.stringify(out["refused once"]));
});
test("a dead segment closes the connection instead of hanging or lying", () => {
  assert.equal(out.dead.how, "closed");
  assert.ok(out.dead.prefix);
  assert.ok(out.dead.ranges.length <= 4, "bounded attempts");
});
test("the report shows how many segments were continued", () => {
  const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8");
  assert.match(app, /ps\.resumed \? " \| pedazos continuados: " \+ ps\.resumed/);
});
test("a segment the CDN never answers is asked again before the TV gives up", () => {
  for (const name of ["silent", "silent twice"]) {
    assert.ok(out[name].whole, name + JSON.stringify(out[name]));
    assert.ok(out[name].ms < 5500, name + " " + out[name].ms + " ms");
    assert.equal(out[name].resumed, 1);
  }
  assert.ok(out["late then cut"].whole, JSON.stringify(out["late then cut"]));
});
test("a slow but working server keeps its first answer", () => {
  const r = out["slow server"];
  assert.ok(r.whole && r.ms < 4300, JSON.stringify(r));
  assert.equal(r.resumed, 0);
});
test("movies never get a second request", () => {
  assert.ok(out["slow movie"].whole);
  assert.equal(out["slow movie"].ranges.length, 1);
});
