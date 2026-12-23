'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}

/* Paused at minute 26 in Normal; `tick(position)` is one more second of playback. */
function paused(options) {
  var o = options || {}, at = 1560;
  var box = {
    X: { playerMode: o.live ? 'live' : 'vod', screen: 'player' }, gr: 'http://a', br: o.smooth ? 'http://relay' : '',
    wr: false, Cr: 0, Xi: 0, vodPauseTime: 1, vodUserPaused: true, seeks: [], log: [], now: 1e12, step: null,
    Ir: 0, Er: null, Or: false, qr: null,
    jr: function () {}, ai: String, Hr: function () { return 3600; }, oi: function () {}, si: function () {}, Gr: function () {},
    logVod: function (ev, detail) { box.log.push(ev + ' ' + detail); },
    setInterval: function (fn) { box.step = fn; return 1; }, clearInterval: function () { box.step = null; },
    setTimeout: function () {}, clearTimeout: function () {}
  };
  box.xe = {
    readyState: 4, paused: true, pos: at, play: function () { box.xe.paused = false; },
    get currentTime() { return this.pos; }, set currentTime(v) { box.seeks.push(v); this.pos = v; }
  };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut('  var vodPausedAt = 0', '  function Mr()') + cut('  function Mr()', '  var Ir = 0,') + cut('  function Rr()', '  function li('), box);
  box.markVodPause();
  box.tick = function (pos) { box.now += 1000; box.xe.pos = pos; if (box.step) box.step(); };
  return box;
}

[[1800, 'forward'], [1200, 'back']].forEach(function (c) {
  test('a jump ' + c[1] + ' after a pause returns to the paused minute once and is noted', function () {
    var box = paused();
    box.Mr();
    box.tick(c[0]); box.tick(c[0] + 1);
    assert.deepEqual(box.seeks, [1560]);
    assert.equal(box.log.length, 1);
    assert.match(box.log[0], /^saltó al seguir .*1560/);
    box.tick(c[0]); box.tick(c[0] + 1);
    assert.equal(box.seeks.length, 1, 'never insists');
  });
});

test('normal playback, a slow start and small differences are left alone', function () {
  var box = paused();
  box.Mr();
  box.tick(1560); box.tick(1560); box.tick(1566);
  for (var n = 0; n < 200; n++) box.tick(1566 + n);
  assert.deepEqual(box.seeks, []);
  assert.equal(box.step, null, 'stops watching after a while');
});

test('a jump when the stored data runs out is also corrected', function () {
  var box = paused();
  box.Mr();
  for (var n = 1; n <= 60; n++) box.tick(1560 + n);
  box.tick(1900); box.tick(1901);
  assert.deepEqual(box.seeks, [1620]);
});

test('a seek by the viewer is respected, before or after resuming', function () {
  var box = paused();
  box.Ir = 300;
  box.Rr();
  box.Mr();
  box.tick(1860); box.tick(1861);
  assert.deepEqual(box.seeks, [1860]);
  box = paused();
  box.Mr();
  box.tick(1561);
  box.Ir = 300;
  box.Rr();
  box.tick(1861); box.tick(1862);
  assert.deepEqual(box.seeks, [1861]);
  assert.equal(box.log.length, 0);
});

test('live channels, Smooth Mode and another title are never touched', function () {
  [{ live: true }, { smooth: true }].forEach(function (o) {
    var box = paused(o);
    box.Mr();
    box.tick(1800); box.tick(1801);
    assert.deepEqual(box.seeks, []);
  });
  var box = paused();
  box.Mr();
  box.gr = 'http://b';
  box.tick(5); box.tick(6);
  assert.deepEqual(box.seeks, []);
});

test('the position is stored when the viewer pauses', function () {
  assert.match(cut('(xe.onpause = function () {', '(xe.onplay = function'), /markVodPause\(\)/);
});
