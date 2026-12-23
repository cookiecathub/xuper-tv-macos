'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function setup(stored) {
  var store = stored || {};
  var box = {
    X: { playerMode: 'vod', screen: 'player', streamMode: 'smooth', playerItem: { type: 'movie', title: 'Secret title' } },
    xe: { currentTime: 725, readyState: 1, paused: false, videoWidth: 0, error: { code: 4 } },
    window: { __xuperTiming: { firstFrameMs: -1 } }, APP_VERSION: '9.9.9', now: 1e12, timers: [],
    x: function () { return false; }, _r: function () { return 'ts'; }, Ka: String, gr: 'http://a',
    Vr: function () { return box.xe.currentTime; }, store: store,
    localStorage: { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = v; } }
  };
  box.Date = { now: function () { return box.now; } };
  box.setTimeout = function (fn, ms) { box.timers.push({ fn: fn, ms: ms }); return box.timers.length; };
  box.clearTimeout = function (id) { if (id) box.timers[id - 1].fn = function () {}; };
  vm.createContext(box);
  var start = app.indexOf('  var VOD_LOG_KEY'), end = app.indexOf('  function logLive(', start);
  assert.ok(start > 0 && end > start, 'missing the movie failure log');
  vm.runInContext(app.slice(start, end), box);
  return box;
}

test('a movie failure is described and survives closing the app, without the title', function () {
  var box = setup();
  box.logVod('error');
  var later = setup(box.store);
  later.now = box.now + 2 * 3600e3;
  later.X.playerMode = 'live';
  var lines = later.vodLogLines();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^error \| película \| Fluido ts \| min 12:05 \| err=4 rs=1 \| sin imagen \| hace 2 h \| v9\.9\.9$/);
  assert.doesNotMatch(JSON.stringify(box.store), /Secret/);
});

test('live channels are not logged, repeats are folded and the list is short', function () {
  var box = setup();
  box.X.playerMode = 'live';
  box.logVod('error');
  assert.equal(box.vodLogLines().length, 0);
  box.X.playerMode = 'vod';
  box.logVod('error');
  box.logVod('error');
  assert.equal(box.vodLogLines().length, 1);
  for (var n = 0; n < 20; n++) { box.now += 60e3; box.logVod('error'); }
  assert.equal(box.vodLogLines().length, 6);
  assert.equal(JSON.parse(box.store[box.VOD_LOG_KEY]).length, 8);
  box.now += 8 * 86400e3;
  assert.equal(box.vodLogLines().length, 0, 'old failures are not reported');
});

test('a movie that never starts is noted, one that starts or was closed is not', function () {
  var box = setup();
  box.watchVodStart('http://a');
  assert.equal(box.timers[0].ms, 25000);
  box.timers[0].fn();
  assert.match(box.vodLogLines()[0], /^no abre/);
  box = setup();
  box.watchVodStart('http://a');
  box.window.__xuperTiming.firstFrameMs = 900;
  box.timers[0].fn();
  assert.equal(box.vodLogLines().length, 0);
  box = setup();
  box.watchVodStart('http://a');
  box.gr = 'http://b';
  box.timers[0].fn();
  assert.equal(box.vodLogLines().length, 0);
});

test('a long wait for data is noted only if the position did not move', function () {
  var box = setup();
  box.window.__xuperTiming.firstFrameMs = 900;
  box.watchVodWait();
  box.timers[0].fn();
  assert.match(box.vodLogLines()[0], /^se quedó cargando/);
  box = setup();
  box.watchVodWait();
  box.xe.currentTime += 3;
  box.timers[0].fn();
  assert.equal(box.vodLogLines().length, 0);
});

test('one failed opening leaves a single line', function () {
  var box = setup();
  box.watchVodStart('http://a');
  box.logVod('error');
  box.now += 2000;
  box.logVod('no se pudo abrir');
  box.timers[0].fn();
  var lines = box.vodLogLines();
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^no se pudo abrir/);
});

test('a broken storage never interrupts playback', function () {
  var box = setup();
  box.localStorage.setItem = function () { throw new Error('full'); };
  assert.doesNotThrow(function () { box.logVod('error'); });
  assert.doesNotThrow(function () { setup({ xuper_vod_log_v1: '{broken' }).vodLogLines(); });
});

test('each detected failure is noted and the report prints them', function () {
  ['no se pudo abrir', 'congelado', 'tirones', 'sin imagen', 'Fluido no arrancó', 'sin señal'].forEach(function (name) {
    assert.ok(app.indexOf('logVod("' + name + '"') > 0, name);
  });
  var at = app.indexOf('PELICULAS Y SERIES (ultimas fallas)');
  assert.ok(at > 0 && at < app.indexOf('TV EN VIVO (ultimos eventos)'));
});
