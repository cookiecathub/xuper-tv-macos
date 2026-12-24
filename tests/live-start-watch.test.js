'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8');

function block(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}
function clock(box) {
  var timers = [], now = 0, id = 0;
  box.setTimeout = function (fn, ms) { timers.push({ id: ++id, at: now + (ms || 0), fn: fn }); return id; };
  box.clearTimeout = function (n) { timers = timers.filter(function (t) { return t.id !== n; }); };
  return function (ms) {
    var until = now + ms;
    for (;;) {
      timers.sort(function (a, b) { return a.at - b.at; });
      if (!timers.length || timers[0].at > until) break;
      var next = timers.shift();
      now = next.at;
      next.fn();
    }
    now = until;
  };
}
function video() {
  return {
    currentTime: 0, readyState: 0, paused: false, src: 'x', style: {},
    buffered: { length: 0 }, plays: 0, attrs: {},
    play: function () { this.plays++; this.paused = false; },
    pause: function () { this.paused = true; }, load: function () {},
    removeAttribute: function (n) { if (n === 'src') this.src = ''; },
    setAttribute: function () {}
  };
}

function player(version) {
  var box = {
    X: { playerMode: 'live', screen: 'player', channel: 0, streamError: '' }, F: [{ name: 'A' }],
    xe: video(), logs: [], reloads: 0, status: '', stored: {},
    liveStallTimer: null, liveWatchSample: 0, liveUserPaused: false, liveStallRetries: 0,
    navigator: { userAgent: version < 3 ? 'Web0S Safari/537' : 'Web0S Chrome/79.0' },
    xWebosVersion: function () { return version; }
  };
  box.localStorage = { setItem: function (k, v) { box.stored[k] = v; }, getItem: function (k) { return box.stored[k] || null; } };
  box.gr = 'http://127.0.0.1:1/media/a/stream.m3u8';
  box.answers = [200]; box.probes = 0;
  box.XMLHttpRequest = function () {
    this.open = function (m, url) { assert.equal(url, box.gr); };
    this.abort = function () {};
    this.send = function () {
      box.probes++;
      this.status = box.answers.length > 1 ? box.answers.shift() : box.answers[0];
      this.status ? this.onload() : this.onerror();
    };
  };
  box.logLive = function (ev) { box.logs.push(ev); };
  box.jr = function (text) { box.status = text; };
  box.Dr = function () {};
  box.start = function () { box.watchLiveStall(box.liveStartDelay(), 1); box.probeLiveStart(box.gr); };
  box.to = function () { box.reloads++; box.start(); };
  vm.createContext(box);
  box.tick = clock(box);
  vm.runInContext(block('  var LIVE_TS_KEY', '  function logLive('), box);
  vm.runInContext(block('  function clearLiveStallWatch()', '  /* TV en vivo: no se hace seek ni se fuerza'), box);
  vm.runInContext(block('  function resetLiveLatencyGuard()', '  /* Recuperación de TV en vivo ante error'), box);
  vm.runInContext(block('  function watchLiveStall(', '  function to(e, t, force)'), box);
  return box;
}

test('a channel that never starts is reloaded twice and then explained', function () {
  var box = player(6);
  box.watchLiveStall(box.liveStartDelay(), 1);
  box.tick(24000);
  assert.equal(box.reloads, 0);
  box.tick(200000);
  assert.equal(box.reloads, 2);
  assert.match(box.status, /no responde/i);
  assert.equal(box.liveNoStart, true, 'later player events must not cover the message');
  assert.equal(box.logs.filter(function (e) { return /^nostart/.test(e); }).length, 1);
  assert.equal(box.liveTsExt, 0, 'newer TVs never change the address format');
});

test('a channel the server does not have is explained in seconds after one reload', function () {
  var box = player(6);
  box.answers = [404];
  box.start();
  box.tick(30000);
  assert.equal(box.reloads, 1);
  assert.match(box.status, /no está disponible/i);
  assert.equal(box.liveNoStart, true);
  var probes = box.probes;
  box.tick(200000);
  assert.equal(box.reloads, 1, 'nothing else runs behind the message');
  assert.equal(box.probes, probes);
});

test('a missing channel is recognised even if some answers are dropped', function () {
  var box = player(6);
  box.answers = [0, 404, 0, 404, 404, 0, 404];
  box.start();
  box.tick(45000);
  assert.match(box.status, /no está disponible/i);
});

test('slow, rejected or dropped connections keep the full wait', function () {
  [200, 409, 503, 0].forEach(function (status) {
    var box = player(6);
    box.answers = [status];
    box.start();
    box.tick(24000);
    assert.equal(box.reloads, 0, 'status ' + status);
    assert.equal(box.status, '');
  });
});

test('a channel that starts, or was changed, is not asked about', function () {
  var box = player(6);
  box.answers = [404];
  box.start();
  box.clearLiveStallWatch();
  box.tick(100000);
  assert.equal(box.probes, 0);
  box = player(6);
  box.answers = [404];
  box.start();
  box.xe.readyState = 4;
  box.tick(20000);
  assert.equal(box.probes, 0);
});

test('a continuous stream is never downloaded to check it', function () {
  var box = player(6);
  box.gr = 'http://127.0.0.1:1/media/a/stream.ts';
  box.answers = [404];
  box.start();
  box.tick(24000);
  assert.equal(box.probes, 0);
});

test('every live start is checked', function () {
  assert.match(block('  function Gr(e, t) {', 'kr(e))) {'), /probeLiveStart\(e\)/);
});

test('a slow channel that is already receiving video gets more time', function () {
  var box = player(6);
  box.xe.buffered = { length: 1, end: function () { return 3; }, start: function () { return 0; } };
  box.watchLiveStall(box.liveStartDelay(), 1);
  box.tick(26000);
  assert.equal(box.reloads, 0);
  box.xe.currentTime = 5;
  box.tick(26000);
  assert.equal(box.reloads, 0);
});

test('a pause chosen by the viewer is still respected', function () {
  var box = player(6);
  box.xe.paused = true;
  box.liveUserPaused = true;
  box.xe.readyState = 4;
  box.watchLiveStall(20000);
  box.tick(100000);
  assert.equal(box.reloads, 0);
  assert.equal(box.xe.plays, 0);
});

test('webOS 1 and 2 try the .ts address only after the normal one fails', function () {
  var box = player(1.4);
  assert.equal(box.liveTsExt, 0);
  box.watchLiveStall(box.liveStartDelay(), 1);
  box.tick(box.liveStartDelay() + 10);
  assert.equal(box.reloads, 1);
  assert.equal(box.liveTsExt, 1);
  box.rememberLiveTs();
  assert.equal(box.stored[box.LIVE_TS_KEY], '1');
  box.tick(200000);
  assert.equal(box.reloads, 2);
});

test('an old firmware number on a newer engine is not treated as webOS 1 or 2', function () {
  var box = player(1.4);
  box.navigator.userAgent = 'Web0S Chrome/53.0';
  assert.equal(box.isOldLivePlayer(), false);
});

function preview() {
  var classes = {};
  var box = {
    X: { screen: 'home', tab: 0, channel: 0 }, F: [{ name: 'A', channelCode: 'a' }],
    Ot: video(), Nt: 0, Rt: null, Vt: '', qt: { textContent: '' }, requests: [], logs: [],
    document: { hidden: false }, liveTsExt: 0, D: function () {}, renderHomeRecents: function () {},
    ie: { classList: {
      add: function (n) { classes[n] = 1; },
      remove: function () { for (var i = 0; i < arguments.length; i++) delete classes[arguments[i]]; },
      contains: function (n) { return !!classes[n]; } } }
  };
  box.logLive = function (ev) { box.logs.push(ev); };
  box.P = function (method, payload, cb) { box.requests.push(payload); cb(null, { proxyPath: 'http://p' }); };
  vm.createContext(box);
  box.tick = clock(box);
  vm.runInContext(block('  var previewLeft', '  function Xt(e, t)'), box);
  return box;
}

test('leaving home stops the preview and coming back resumes it', function () {
  var box = preview();
  box.Wt(box.F[0]);
  box.tick(300);
  assert.equal(box.requests.length, 1);
  assert.equal(box.Ot.src, 'http://p');
  box.X.screen = 'settings';
  box.syncPreviewScreen('settings');
  assert.equal(box.Ot.src, '');
  assert.equal(box.Ot.paused, true);
  box.tick(100000);
  assert.equal(box.requests.length, 1, 'nothing is requested outside home');
  box.X.screen = 'home';
  box.syncPreviewScreen('home');
  box.tick(300);
  assert.equal(box.requests.length, 2);
});

test('entering home the first time does not start a preview', function () {
  var box = preview();
  box.syncPreviewScreen('home');
  box.tick(1000);
  assert.equal(box.requests.length, 0);
});

test('a frozen preview reloads at most twice, a moving or hidden one never', function () {
  var box = preview();
  box.Wt(box.F[0]);
  for (var n = 0; n < 12; n++) { box.tick(10000); box.Ot.currentTime += 10; }
  assert.equal(box.requests.length, 1);
  box.document.hidden = true;
  box.tick(100000);
  assert.equal(box.requests.length, 1);
  box.document.hidden = false;
  box.tick(300000);
  assert.equal(box.requests.length, 3);
  assert.equal(box.requests[1].force, 1);
  assert.ok(box.logs.indexOf('vista-stall') >= 0);
});

test('every screen change goes through the preview check', function () {
  assert.match(block('  function lt(e) {', '  var dt = 0,'), /syncPreviewScreen\(e\)/);
  assert.match(app, /rememberLiveTs\(\)/);
});
