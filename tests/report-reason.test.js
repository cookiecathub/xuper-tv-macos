'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var http = require('http');
var vm = require('vm');

var root = path.join(__dirname, '..', 'webos');
var app = fs.readFileSync(path.join(root, 'fidelity', 'js', 'app.js'), 'utf8');
var proxy = fs.readFileSync(path.join(root, 'services', 'com.webosflux.xuptertv.fidelity.service', 'proxy.js'), 'utf8');

function block(source, from, to) {
  var start = source.indexOf(from), end = source.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, 'missing ' + from);
  return source.slice(start, end);
}
function element(tag, cls, text) {
  var node = { className: cls || '', textContent: text || '', children: [], style: {}, parentNode: null };
  node.appendChild = function (c) { c.parentNode = node; node.children.push(c); };
  node.removeChild = function (c) { node.children.splice(node.children.indexOf(c), 1); c.parentNode = null; };
  return node;
}
function setup() {
  var box = { Xa: {}, e: element, i: function (el) { return el; }, rt: function (el) { box.focus = el; }, Ka: String };
  vm.createContext(box);
  vm.runInContext(block(app, '  var REPORT_REASONS = [', '  function Ka('), box);
  return box;
}

test('the report keeps the newest events and folds quick channel changes', function () {
  var box = setup();
  var list = [];
  for (var n = 0; n < 14; n++) list.push({ ev: 'zap', ch: 'C' + n });
  for (n = 0; n < 12; n++) list.push({ ev: 'waiting', t: n, ch: 'C13' });
  var out = box.xReportEvents(list, 14);
  assert.equal(out.length, 13);
  assert.equal(out[0].ch, 'C13');
  assert.equal(out[0].skipped, 13);
  assert.equal(out[12].t, 11, 'the last event is always sent');
  assert.equal(box.xReportEvents(list, 5)[4].t, 11);
  assert.equal(list[13].skipped, undefined, 'the source list is not modified');
});

function ask(box) {
  var ui = { panel: element('div'), back: element('div'), sent: 0 };
  box.xAskReportReason(ui.panel, ui.back, function () { ui.sent++; });
  ui.all = function () { return ui.panel.children[0].children; };
  ui.option = function (text) { return ui.all().filter(function (c) { return c.textContent === text; })[0]; };
  ui.sendButton = function () { return ui.all().filter(function (c) { return /dg-reason-send/.test(c.className); })[0]; };
  ui.marked = function () {
    return ui.all().filter(function (c) { return /is-marked/.test(c.className); }).map(function (c) { return c.textContent; });
  };
  return ui;
}

test('several reasons go in one report', function () {
  var box = setup(), ui = ask(box), names = box.REPORT_REASONS;
  assert.equal(box.focus, ui.option(names[0]));
  box.focus._activate();
  box.focus._onMove('right');
  box.focus._onMove('down');
  assert.equal(box.focus, ui.option(names[3]));
  box.focus._activate();
  assert.equal(ui.sent, 0, 'marking does not send');
  assert.deepEqual(ui.marked(), [names[0], names[3]]);
  ui.option(names[7])._activate();
  ui.option(names[7])._activate();
  assert.deepEqual(ui.marked(), [names[0], names[3]], 'a second press removes the mark');
  for (var n = 0; n < 5; n++) box.focus._onMove('down');
  assert.equal(box.focus, ui.sendButton());
  box.focus._activate();
  assert.equal(ui.sent, 1);
  assert.equal(ui.panel.children.length, 0);
  assert.equal(box.focus, ui.back);
  assert.equal(box.Xa.reason, names[0] + '; ' + names[3]);
});

test('nothing is sent until something is marked, except "Ninguno"', function () {
  var box = setup(), ui = ask(box);
  ui.sendButton()._activate();
  assert.equal(ui.sent, 0);
  assert.equal(ui.panel.children.length, 1);
  ui.option('Ninguno, solo envío el reporte')._activate();
  assert.equal(ui.sent, 1);
  assert.equal(box.Xa.reason, 'Ninguno, solo envío el reporte');
});

test('the cancel button closes the question without sending', function () {
  var box = setup();
  var panel = element('div'), back = element('div'), sent = 0;
  box.xAskReportReason(panel, back, function () { sent++; });
  box.xAskReportReason(panel, back, function () { sent++; });
  assert.equal(panel.children.length, 1, 'the question is shown once');
  box.focus._onMove('up');
  assert.match(box.focus.className, /cancel/);
  box.focus._activate();
  assert.equal(panel.children.length, 0);
  assert.equal(box.focus, back);
  assert.equal(sent, 0);
});

test('"Otro problema" asks for one more detail and keeps the other marks', function () {
  var box = setup(), ui = ask(box), first = box.REPORT_REASONS[0];
  ui.option(first)._activate();
  ui.option('Otro problema')._activate();
  assert.equal(ui.panel.children.length, 1);
  ui.option('Se escucha un canal de fondo')._activate();
  assert.equal(ui.sent, 0);
  assert.deepEqual(ui.marked(), [first, 'Otro problema']);
  assert.equal(box.focus, ui.option('Otro problema'));
  ui.sendButton()._activate();
  assert.equal(box.Xa.reason, first + '; Otro problema: Se escucha un canal de fondo');
});

test('Back closes the question instead of leaving the section', function () {
  var box = setup();
  var panel = element('div'), back = element('div');
  box.xAskReportReason(panel, back, function () { assert.fail('sent'); });
  box.focus._cancel();
  assert.equal(panel.children.length, 0);
  assert.equal(box.focus, back);
  var handler = app.slice(app.indexOf('if ("settings" === X.screen && (461 === t'));
  var cancel = handler.indexOf('X.focus._cancel()');
  assert.ok(cancel > 0 && cancel < handler.indexOf('var inRight'));
});

test('the reason goes near the top, before the size limit of the message', function () {
  var at = app.indexOf('t.push("REPORTE DE SOPORTE XUPERTV")');
  var reason = app.indexOf('"Qué pasó: "', at);
  assert.ok(reason > at && reason < app.indexOf('"Pantalla: "', at));
});

test('a segment without a declared size reports its real size', function (t, done) {
  var box = { stats: { seg: [] } };
  vm.createContext(box);
  vm.runInContext(block(proxy, 'function noteSegBegin(', 'function handler('), box);
  var server = http.createServer(function (req, res) {
    var h = box.noteSegBegin(req.url, res);
    res.on('finish', function () { box.noteSegEnd(h, res, ''); });
    res.write(Buffer.alloc(100000));
    res.end(Buffer.alloc(100000));
  }).listen(0, '127.0.0.1', function () {
    http.get({ port: server.address().port, path: '/a.ts', agent: false }, function (res) {
      res.resume().on('end', function () {
        setTimeout(function () {
          server.close();
          assert.ok(box.stats.seg[0].len >= 200000, 'len ' + box.stats.seg[0].len);
          done();
        }, 30);
      });
    });
  });
});
