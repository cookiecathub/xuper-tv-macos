"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("a dropped connection does not leave a live channel stuck on HTTPS", () => {
  const run = spawnSync(
    process.execPath,
    [path.join(__dirname, "live-protocol-scenario.js")],
    { encoding: "utf8", timeout: 30000 }
  );
  assert.equal(run.status, 0, run.stderr);
});
