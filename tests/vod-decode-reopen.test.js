'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}
function tv() {
  var box = { X: { playerMode: 'vod', screen: 'player', streamMode: 'normal', playerItem: {} }, gr: 'a', br: '', now: 1e9, opened: [],
    xe: { currentTime: 0, readyState: 4 }, jr: function () {}, logVod: function () {}, setInterval: function () { return 1; }, clearInterval: function () {},
    setTimeout: function (fn) { fn(); }, sr: function (at) { box.opened.push(at); box.gr += 'x'; } };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut('  var vodSeekTimer = null', '  function Mr()'), box);
  return box;
}

test('a decoder failure after a jump reopens the title at the asked minute', function () {
  var box = tv();
  box.noteVodPlaying(); box.xe.currentTime = 2330; box.seekVod(2360);
  box.now += 7000; box.xe.currentTime = 2406;
  assert.equal(box.reopenAfterDecodeError(), true);
  assert.deepEqual(box.opened, [2360]);
});
test('without a recent jump it reopens where the picture was', function () {
  var box = tv();
  box.noteVodPlaying(); box.seekVod(600); box.now += 60000; box.xe.currentTime = 655;
  assert.equal(box.reopenAfterDecodeError(), true);
  assert.deepEqual(box.opened, [655]);
});
test('a title this TV cannot decode is not reopened forever', function () {
  var box = tv();
  box.xe.currentTime = 900; box.seekVod(900);
  assert.equal(box.reopenAfterDecodeError(), false, 'it never played');
  for (var n = 0; n < 3; n++) { box.noteVodPlaying(); assert.equal(box.reopenAfterDecodeError(), true); }
  box.noteVodPlaying(); assert.equal(box.reopenAfterDecodeError(), false);
  box.now += 130000; assert.equal(box.reopenAfterDecodeError(), true);
});
test('only movies in Normal use it', function () {
  var box = tv(); box.noteVodPlaying(); box.xe.currentTime = 50;
  box.br = 'relay'; assert.equal(box.reopenAfterDecodeError(), false);
  box.br = ''; box.X.playerMode = 'live'; assert.equal(box.reopenAfterDecodeError(), false);
  assert.match(app, /3 === t &&\s*reopenAfterDecodeError\(\)/);
});
