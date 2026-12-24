'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
var app = read('js/app.js');
var css = read('css/clean.css').replace(/\/\*[\s\S]*?\*\//g, '');
var start = app.indexOf('(ze.netdiag = (function () {');
var panel = app.slice(start, app.indexOf('(ze.parent = (function () {', start));

function boxes() {
  var out = [];
  panel.replace(/var (\w+) = e\("div", "dg-btn[^"]*", "([^"]+)"\);\s*i\(\1, (\d+), (\d+), (\d+), (\d+)\)/g,
    function (all, name, text, x, y, w, h) {
      out.push({ text: text, x: +x, y: +y, w: +w, h: +h });
      return all;
    });
  return out;
}
function rule(selector) {
  var body = '';
  css.replace(/([^{}]+)\{([^}]*)\}/g, function (all, names, b) {
    if (names.split(',').map(function (n) { return n.trim(); }).indexOf(selector) >= 0) body += b;
    return all;
  });
  return body;
}

test('every diagnostics button has room for its text and none overlap', function () {
  var list = boxes();
  assert.equal(list.length, 7);
  var size = Number((/font-size:\s*(\d+)px/.exec(rule('.dg-btn')) || [0, 29])[1]);
  list.forEach(function (b, n) {
    var text = b.text === 'Analizar red' ? 'Analizar de nuevo' : b.text;
    assert.ok(text.length * size * 0.6 + 40 <= b.w, text + ' does not fit in ' + b.w);
    assert.ok(b.x >= 52 && b.x + b.w <= 1432, b.text + ' leaves the panel');
    list.slice(n + 1).forEach(function (o) {
      assert.ok(b.x + b.w <= o.x || o.x + o.w <= b.x || b.y + b.h <= o.y || o.y + o.h <= b.y, b.text + ' over ' + o.text);
    });
  });
});

test('the panel description fits on one line above the separator', function () {
  var note = /"dg-note",\s*"([^"]+)"/.exec(panel)[1];
  assert.ok(note.length <= 115, String(note.length));
  var top = Number(/top:\s*(\d+)px/.exec(rule('.dg-note'))[1]);
  var line = Number(/"sp-hr"\), 0, (\d+)/.exec(panel)[1]);
  assert.ok(top >= 133 && top + 32 <= line);
});

test('a report replaces the domain table instead of sitting under its header', function () {
  assert.match(rule('.settings-panel.is-report .dg-head'), /display:\s*none/);
  assert.equal((panel.match(/xNetdiagReport\(l, !0\)/g) || []).length, 3);
  assert.match(app.slice(app.indexOf('function Ja(t, i, n) {'), app.indexOf('function Ja(t, i, n) {') + 90), /xNetdiagReport\(i, !1\)/);
});

test('the arrows move between both button rows and only the left edge leaves them', function () {
  var from = app.indexOf('  function xGridMoves(rows) {');
  assert.ok(from > 0, 'xGridMoves');
  var focused = null;
  var grid = new Function('rt', app.slice(from, app.indexOf('\n  }\n', from) + 4) + 'return xGridMoves;')(function (el) { focused = el.id; });
  var top = ['a', 'b', 'c'].map(function (id) { return { id: id }; });
  var low = ['d', 'e', 'f', 'g'].map(function (id) { return { id: id }; });
  grid([top, low]);
  var go = function (el, dir) { focused = null; var used = el._onMove(dir); return used ? focused || el.id : 'default'; };
  assert.deepEqual(['down', 'up', 'left', 'right'].map(function (d) { return go(top[0], d); }), ['d', 'a', 'default', 'b']);
  assert.deepEqual(top.map(function (el) { return go(el, 'down'); }), ['d', 'e', 'g']);
  assert.deepEqual(low.map(function (el) { return go(el, 'up'); }), ['a', 'b', 'b', 'c']);
  assert.deepEqual(['down', 'left', 'right'].map(function (d) { return go(low[3], d); }), ['g', 'f', 'g']);
  assert.equal(go(low[0], 'left'), 'default');
  assert.match(panel, /xGridMoves\(\[\[n, r, btnSend\], \[q, qs, btnReset, btnDev\]\]\)/);
});

test('a video server that answers is not reported as blocked by the operator', function (t, done) {
  var from = app.indexOf('  function xVideoBlocked(layer) {');
  assert.ok(from > 0, 'xVideoBlocked');
  var blocked = new Function(app.slice(from, app.indexOf('\n  }\n', from) + 4) + 'return xVideoBlocked;')();
  assert.equal(blocked({ ok: false, error: 'ECONNRESET' }), true);
  assert.equal(blocked({ ok: false, status: 403 }), true);
  assert.equal(blocked({ ok: false, status: 451 }), true);
  assert.equal(blocked({ ok: false, status: 404 }), false);
  assert.equal(blocked({ ok: false, status: 409 }), false);
  assert.equal(blocked({ ok: false, timeout: true }), false);
  assert.equal(blocked({ ok: true }), false);

  /* The live link is single use, so its CDN answers 409 to this extra probe. */
  var status = 409;
  var server = require('node:http').createServer(function (req, res) { res.statusCode = status; res.end(); });
  server.listen(0, '127.0.0.1', function () {
    var url = 'http://127.0.0.1:' + server.address().port + '/live.m3u8';
    var netdiag = require('../webos/services/com.webosflux.xuptertv.fidelity.service/netdiag.js');
    netdiag.runLayers({ liveUrl: url, vodUrl: url }, function (error, layers) {
      status = 404;
      netdiag.runLayers({ liveUrl: url }, function (error2, second) {
        server.close();
        assert.equal(layers.live.ok, true);
        assert.equal(layers.vod.ok, false);
        assert.equal(second.live.ok, false);
        done();
      });
    });
  });
});
