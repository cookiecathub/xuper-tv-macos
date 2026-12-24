'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var root = path.join(__dirname, '..', 'webos');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
var app = read('fidelity/js/app.js');
var magis = read('services/com.webosflux.xuptertv.fidelity.service/magis.js');
function cut(src, from, to) {
  var start = src.indexOf(from), end = src.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return src.slice(start, end);
}

/* `lands(asked)` is where the TV really starts playing after a request. */
function tv(lands, options) {
  var o = options || {};
  var box = { X: { playerMode: o.live ? 'live' : 'vod', screen: 'player' }, gr: 'a', br: o.smooth ? 'r' : '', seeks: [], log: [], now: 1e12, step: null,
    logVod: function (a, b) { box.log.push(a + ' ' + b); },
    setInterval: function (fn) { box.step = fn; return 1; }, clearInterval: function () { box.step = null; } };
  box.xe = { readyState: 4, paused: false, seeking: false, pos: 0, real: 0, wait: 0,
    get currentTime() { return this.wait > 0 ? this.asked : this.pos; },
    set currentTime(v) { box.seeks.push(v); this.asked = v; this.pos = lands(v); this.wait = 1; } };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut(app, '  var vodSeekTimer = null', '  function Mr()'), box);
  box.play = function (ticks) {
    for (var n = 0; n < ticks; n++) {
      box.now += 500;
      if (box.xe.wait > 0) box.xe.wait--;
      else if (!box.xe.paused) box.xe.pos += 0.5;
      if (box.step) box.step();
    }
  };
  return box;
}

test('a seek that lands 34 s later is asked again with the difference removed', function () {
  var box = tv(function (v) { return v + 34; });
  box.seekVod(600);
  box.play(20);
  assert.equal(box.seeks.length, 2);
  assert.ok(Math.abs(box.seeks[1] - 566) < 1, String(box.seeks[1]));
  assert.ok(Math.abs(box.xe.pos - 600) < 10);
  assert.equal(box.log.length, 1);
  box.play(100);
  assert.equal(box.seeks.length, 2, 'never insists');
  assert.equal(box.step, null);
});

test('a seek that lands early is corrected too', function () {
  var box = tv(function (v) { return v - 15; });
  box.seekVod(600);
  box.play(20);
  assert.ok(Math.abs(box.seeks[1] - 615) < 1);
});

test('exact seeks, Smooth Mode, live and ignored seeks are left alone', function () {
  [tv(function (v) { return v + 2; }), tv(function (v) { return v + 34; }, { smooth: true }),
    tv(function (v) { return v + 34; }, { live: true }), tv(function () { return 0; })].forEach(function (box) {
    box.seekVod(600);
    box.play(60);
    assert.deepEqual(box.seeks, [600]);
  });
});

test('a paused seek waits, and opening another title cancels it', function () {
  var box = tv(function (v) { return v + 34; });
  box.xe.paused = true;
  box.seekVod(600);
  box.play(20);
  assert.equal(box.seeks.length, 1);
  box.xe.paused = false;
  box.play(10);
  assert.equal(box.seeks.length, 2);
  var other = tv(function (v) { return v + 34; });
  other.seekVod(600);
  other.gr = 'b';
  other.play(20);
  assert.equal(other.seeks.length, 1);
});

test('every position asked in Normal goes through the check', function () {
  ['seekVod(vodResumeSeekAt)', 'seekVod(e)', 'seekVod(good)', 'seekVod(n)', 'seekVod(resumeAt)'].forEach(function (call) {
    assert.ok(app.indexOf(call) > 0, call);
  });
});

test('the portal quality labels are understood and the best one goes first', function () {
  var box = { trim: function (v) { return String(v == null ? '' : v).trim(); }, text: function (v) { return String(v == null ? '' : v).trim(); } };
  box.fieldNumber = function (v) { var m = /(\d+(?:\.\d+)?)/.exec(String(v == null ? '' : v)); return m ? parseFloat(m[1]) : 0; };
  vm.createContext(box);
  vm.runInContext(cut(magis, 'function trackHeight(', 'function durationSeconds(') + cut(magis, 'function mediaScore(', 'function collectTracks('), box);
  var h = function (q) { return box.trackHeight({ quality: q }); };
  assert.deepEqual(['480p', '720p', '1080p', '1080P', '1440p', '2160p', '4K', 'HD', 'FHD', '1080', ''].map(h), [480, 720, 1080, 1080, 1440, 2160, 2160, 720, 1080, 1080, 0]);
  var order = function () {
    return Array.from(box.rankTracks(['720p', '2160p', '480p', '1080p'].map(function (q) {
      return { quality: q, videoFormat: 'ts', encodeFormat: 'h265', audioInfo: 'spa' };
    }))).map(function (t) { return t.quality; });
  };
  box.xUhdOk = true;
  assert.deepEqual(order(), ['2160p', '1080p', '720p', '480p']);
  box.xUhdOk = false;
  assert.deepEqual(order().slice(0, 3), ['1080p', '720p', '480p'], 'never 4K on a panel without it');
});

/* Quality menu with the given tracks. */
function menu(heights, current) {
  var box = { ZiOptsQuality: { list: [], appendChild: function (b) { this.list.push(b); } }, reopened: 0, saved: 0, notes: [],
    X: { playback: { quality: current || 'auto' }, screen: 'player', playerMode: 'vod' }, window: {},
    un: { a: { tracks: heights.map(function (h) { return { height: h }; }) } }, Ln: function () { return 'a'; }, bn: function () {},
    xFocusIndex: function () { return -1; }, xFocusRestore: function () {}, xUhdPanel: function () { return true; },
    a: function (el) { el.list = []; }, Y: function () { box.saved++; }, ir: function () {}, sr: function () { box.reopened++; },
    jr: function () {}, Yt: function (m) { box.notes.push(m); },
    e: function (tag, cls, label) { var set = {}; return { label: label, set: set, setAttribute: function () {}, classList: { add: function (c) { set[c] = 1; } } }; } };
  vm.createContext(box);
  vm.runInContext(cut(app, '  function trackHeights(', '  function ir()'), box);
  box.refreshQualityOptions();
  box.labels = function () { return box.ZiOptsQuality.list.map(function (b) { return b.label + (b.set['is-selected'] ? '*' : ''); }); };
  return box;
}

test('the menu offers only the qualities the title really has', function () {
  assert.deepEqual(menu([720]).labels(), ['Automática*', '720p']);
  assert.deepEqual(menu([720], '1080').labels(), ['Automática*', '720p']);
  assert.deepEqual(menu([720, 2160, 1080], '1080').labels(), ['Automática', '4K', '1080p*', '720p']);
  assert.deepEqual(menu([]).labels(), ['Automática*', '1080p', '720p'], 'unknown keeps the usual list');
});

test('choosing a quality does not reopen a title that has only one', function () {
  var one = menu([720]);
  one.ZiOptsQuality.list[1]._activate();
  assert.equal(one.saved, 1);
  assert.equal(one.reopened, 0);
  assert.match(one.notes[0], /solo está en 720p/);
  var many = menu([1080, 720]);
  many.ZiOptsQuality.list[2]._activate();
  assert.equal(many.reopened, 1);
});

test('the title page shows the real quality instead of a fixed 4K', function () {
  assert.doesNotMatch(app, /"4K UHD"/);
  assert.match(app, /Mn\(e, function \(\) \{/);
  /* A series knows its first episode only after its details arrive. */
  assert.match(app, /\(dn\(item\), Ca\(item\), Mn\(item, function \(\) \{\n\s+X\.detail === item && showDetailQuality\(item\);/);
});
