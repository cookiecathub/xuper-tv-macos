'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

function cut(name) {
  var start = app.indexOf('  function ' + name + '('), end = app.indexOf('\n  }\n', start);
  assert.ok(start > 0 && end > start, 'missing ' + name);
  return app.slice(start, end + 5);
}

/* Loads the channel list page by page; `step()` runs the next page. */
function setup(pages, saved) {
  var timers = [], none = function () {};
  var box = {
    F: [], Fe: [], X: { channel: 0, screen: 'home', tab: 0 }, Q: { liveChannel: saved },
    At: false, Pt: null, Dt: 0, Et: false, It: true, Lt: [{}], Ce: null, ae: { textContent: '' },
    liveFavoritesOnly: false, liveChannelRestored: false, previews: [],
    liveChannelKey: function (c) { return c.channelCode; },
    Qt: none, hr: none, ao: none, to: none, Yt: none, Jt: none, renderHomeRecents: none, rememberCategoryCount: none,
    homeLiveTitle: function (c) { box.ae.textContent = c.name; },
    Wt: function (c) { box.previews.push(c.name); },
    P: function (method, payload, cb) {
      var list = pages[payload.pageNum - 1];
      cb(null, { channels: list.map(function (n) { return { name: n, channelCode: n }; }), hasMore: payload.pageNum < pages.length });
    },
    setTimeout: function (fn) { timers.push(fn); }
  };
  vm.createContext(box);
  vm.runInContext(cut('restoreLiveChannel') + cut('Gt') + cut('Kt'), box);
  box.step = function () { timers.shift()(); };
  box.last = function () { return box.previews[box.previews.length - 1]; };
  return box;
}
var pages = [['GH VIP', 'AMC'], ['ESPN', 'WIN'], ['TNT']];

test('the preview follows the last channel when it arrives in a later page', function () {
  var box = setup(pages, 'WIN');
  box.Gt();
  assert.equal(box.last(), 'GH VIP');
  box.step();
  assert.equal(box.ae.textContent, 'WIN');
  assert.equal(box.last(), 'WIN', 'name and picture must match');
  box.step();
  assert.deepEqual(box.previews, ['GH VIP', 'WIN'], 'later pages do not restart it');
});

test('a last channel in the first page starts only once', function () {
  var box = setup(pages, 'AMC');
  box.Gt();
  box.step();
  box.step();
  assert.deepEqual(box.previews, ['AMC']);
});

test('a channel chosen while the list loads is kept', function () {
  var box = setup(pages, 'WIN');
  box.Gt();
  box.Kt(1, true);
  box.step();
  box.step();
  assert.equal(box.F[box.X.channel].name, 'AMC');
  assert.equal(box.ae.textContent, 'AMC');
  assert.equal(box.last(), 'AMC');
});
