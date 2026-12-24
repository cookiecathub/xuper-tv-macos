'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var root = path.join(__dirname, '..', 'webos');
var app = fs.readFileSync(path.join(root, 'fidelity', 'js', 'app.js'), 'utf8');
var service = fs.readFileSync(path.join(root, 'services', 'com.webosflux.xuptertv.fidelity.service', 'index.js'), 'utf8');

function block(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}

/* One step is one second: the video advances only when the test says so. */
function live() {
  var tick = null, calls = [];
  var box = {
    X: { playerMode: 'live', screen: 'player', channel: 0, streamError: '' },
    F: [{ name: 'CHV HD' }], document: { hidden: false },
    liveUserPaused: false, liveLogBuf: [], liveLogTimer: 1,
    xe: {
      readyState: 4, paused: false, networkState: 2,
      buffered: { length: 1, start: function () { return 0; }, end: function () { return 30; } },
      getAttribute: function () { return 'x'; }
    },
    setInterval: function (fn) { tick = fn; return 1; },
    clearInterval: function () { tick = null; }
  };
  var at = 10;
  Object.defineProperty(box.xe, 'currentTime', {
    get: function () { return at; }, set: function (v) { calls.push(v); }
  });
  ['play', 'pause', 'load'].forEach(function (n) { box.xe[n] = function () { calls.push(n); }; });
  vm.createContext(box);
  vm.runInContext(block('function logLive(', 'function clearLiveStallWatch('), box);
  vm.runInContext(block('var liveFreezeTimer', 'function clearLiveStallWatch('), box);
  box.watchLiveFreeze();
  return {
    box: box, calls: calls,
    run: function (seconds, moving) {
      for (var i = 0; i < seconds; i++) { if (moving) at += 1; tick && tick(); }
    },
    ticking: function () { return !!tick; },
    events: function () { return box.liveLogBuf; }
  };
}

test('a frozen picture with video loaded is written down when it moves again', function () {
  var p = live();
  p.run(5, true);
  p.run(7, false);
  p.run(2, true);
  var list = p.events();
  assert.equal(list.length, 1);
  assert.equal(list[0].ev, 'congelado');
  assert.equal(list[0].frz, 7);
  assert.equal(list[0].ahead, 15, 'seconds loaded ahead of the frozen picture');
  assert.equal(list[0].ch, 'CHV HD');
  assert.deepEqual(p.calls, [], 'measuring never touches playback');
});

test('short stops, viewer pauses and a hidden app are not freezes', function () {
  var p = live();
  p.run(3, true); p.run(2, false); p.run(1, true);
  p.box.liveUserPaused = true; p.box.xe.paused = true; p.run(20, false);
  p.box.liveUserPaused = false; p.box.xe.paused = false; p.run(1, true);
  p.box.document.hidden = true; p.run(20, false); p.box.document.hidden = false; p.run(1, true);
  assert.equal(p.events().length, 0);
});

test('leaving the channel while frozen keeps the freeze under its own name', function () {
  var p = live();
  p.run(3, true); p.run(9, false);
  p.box.F.push({ name: 'Mega HD' });
  p.box.X.channel = 1;
  p.box.endLiveFreeze();
  assert.equal(p.events()[0].ch, 'CHV HD');
  assert.equal(p.events()[0].frz, 9);
  assert.equal(p.ticking(), false);
  var q = live();
  q.run(6, false); q.box.X.screen = 'settings'; q.run(1, false);
  assert.equal(q.events()[0].frz, 6);
  assert.equal(q.ticking(), false);
});

test('the meter starts with the picture and closes on zap and exit', function () {
  assert.match(block('xe.onplaying = function', 'xe.onended'), /watchLiveFreeze\(\)/);
  assert.match(app, /endLiveFreeze\(\);\s*logLive\("zap"\)/);
  assert.match(block('function zr(skipAbort)', 'X.streamError = ""'), /endLiveFreeze\(\)/);
});

test('the service keeps the freeze data and the report prints it', function () {
  var start = service.indexOf('service.register("liveLog"');
  var body = service.slice(start + 'service.register("liveLog", '.length, service.indexOf('service.register("home"', start)).trim().replace(/\),$/, '');
  var box = { liveLogRing: [], proxy: {}, safeValue: function () { return null; } };
  vm.createContext(box);
  var handler = vm.runInContext('(' + body + ')', box);
  handler({ payload: { events: [{ ev: 'congelado', frz: 7, ahead: 15, ch: 'CHV HD' }, { ev: 'play', t: 1 }] }, respond: function () {} });
  assert.equal(box.liveLogRing[0].frz, 7);
  assert.equal(box.liveLogRing[0].ahead, 15);
  assert.equal('frz' in box.liveLogRing[1], false);
  vm.runInContext(block('function liveFreezeText(', 'function Ka('), box);
  assert.equal(box.liveFreezeText(box.liveLogRing[0]), ' | quieta 7s con 15s cargados');
  assert.equal(box.liveFreezeText(box.liveLogRing[1]), '');
  assert.match(app, /liveFreezeText\(ev\)/);
});

test('repeated starts of one channel take a single line of the report', function () {
  var box = {};
  vm.createContext(box);
  vm.runInContext(block('function xReportEvents(', 'function Ka('), box);
  var out = box.xReportEvents([
    { ev: 'play', t: 10, buf: 0, ch: 'A' }, { ev: 'play', t: 10.1, buf: 12, ch: 'A' },
    { ev: 'play', t: 40, buf: 60, ch: 'A' }, { ev: 'play', t: 40, buf: 9, ch: 'B' }
  ], 14);
  assert.deepEqual(Array.from(out, function (e) { return e.ch + e.t + '/' + e.buf; }), ['A10.1/12', 'A40/60', 'B40/9']);
});

test('the report counts loaded and missing posters', function () {
  var box = { xFreshPosterUrl: function (u) { return u; } };
  vm.createContext(box);
  vm.runInContext(block('var xPosterStats', 'function wirePosterFailover('), box);
  var img = function (u) { return { getAttribute: function () { return u; } }; };
  assert.equal(box.posterReportText(), 'sin datos');
  box.notePoster(img('https://a.example/1.jpg'), true);
  box.notePoster(img('https://b.example/2.jpg'), false);
  box.notePoster(img('https://b.example/2.jpg'), false);
  box.notePoster(img('https://b.example/3.jpg'), false);
  assert.equal(box.posterReportText(), '1 cargadas | 2 sin imagen | ultima falla: b.example');
  box.notePoster(img('https://b.example/2.jpg'), true);
  box.notePoster(img('https://b.example/3.jpg'), true);
  assert.equal(box.posterReportText(), '3 cargadas | 0 sin imagen');
  var wire = block('function wirePosterFailover(', 'function addGoldPosterFallback(');
  assert.match(wire, /notePoster\(img, !1\)/);
  assert.match(wire, /notePoster\(this, !0\)/);
  assert.match(app, /"Portadas: " \+ posterReportText\(\)/);
});
