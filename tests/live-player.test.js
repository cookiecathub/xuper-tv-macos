'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
var app = read('js/app.js');
var css = read('css/clean.css').replace(/\/\*[\s\S]*?\*\//g, '') + read('css/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}

function tv(options) {
  var o = options || {};
  var box = { now: 1e6, timers: [], played: [], shown: '', dt: 0, lastBackKeyDown: 0,
    X: { screen: 'player', playerMode: 'live', channel: 0, channelsOpen: false },
    Q: { recentChannels: o.recent || [] },
    F: ['04', '10', '11', '14', '16'].map(function (n, i) { return { index: Number(n), name: 'C' + n, adult: i === 2 }; }),
    liveChannelKey: function (c) { return 'k' + c.index; },
    isVisibleLiveChannel: function (c) { return !c.adult; },
    isAdultLiveChannel: function (c) { return c.adult; },
    showLiveNumber: function (digits, name) { box.shown = digits ? digits + ' ' + name : ''; },
    Yt: function (text) { box.toast = text; }, pi: function () {},
    clearTimeout: function (id) { box.timers[id - 1] = null; },
    setTimeout: function (fn) { return box.timers.push(fn); } };
  box.Kt = function (n) { box.played.push(n); box.X.channel = n; box.noteLiveChannel(box.F[n]); };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut('  /* Canal anterior y número directo', '  /* Fin: canal anterior y número directo'), box);
  box.watch = function (n, seconds) { box.Kt(n); box.noteLivePlaying(); box.now += seconds * 1000; };
  box.fire = function () { var list = box.timers; box.timers = []; list.forEach(function (fn) { fn && fn(); }); };
  return box;
}

test('the previous channel button alternates between the two watched channels', function () {
  var box = tv();
  box.watch(0, 60); box.watch(3, 60);
  box.liveBackChannel(); assert.equal(box.X.channel, 0);
  box.liveBackChannel(); assert.equal(box.X.channel, 3);
  box.liveBackChannel(); assert.equal(box.X.channel, 0);
});
test('channels only passed through are not the previous channel', function () {
  var box = tv();
  box.watch(0, 60); box.watch(1, 1); box.watch(3, 60);
  box.liveBackChannel();
  assert.equal(box.X.channel, 0);
});
test('after opening the app the previous channel comes from the recent list', function () {
  var box = tv({ recent: ['k4', 'k14'] });
  box.watch(0, 5);
  box.liveBackChannel(); assert.equal(box.X.channel, 3);
  var none = tv();
  none.watch(0, 5); none.played = [];
  none.liveBackChannel(); assert.equal(none.played.length, 0);
});
test('a hidden channel is never opened by either shortcut', function () {
  var box = tv({ recent: ['k4', 'k11'] });
  box.watch(0, 5); box.played = [];
  box.liveBackChannel();
  '11'.split('').forEach(function (d) { box.liveNumberKey(d.charCodeAt(0)); });
  box.fire();
  assert.equal(box.played.length, 0);
});
test('typing a number shows the channel and changes after a pause or with OK', function () {
  var box = tv();
  assert.equal(box.liveNumberKey(49), true); assert.equal(box.liveNumberKey(100), true);
  assert.match(box.shown, /14/); assert.match(box.shown, /C14/); assert.equal(box.played.length, 0);
  box.fire(); assert.equal(box.X.channel, 3); assert.equal(box.shown, '');
  box.liveNumberKey(52); assert.equal(box.liveNumberKey(13), true); assert.equal(box.X.channel, 0);
});
test('an unknown number keeps the channel, and Back only cancels the number', function () {
  var box = tv();
  box.watch(1, 5); box.played = [];
  box.liveNumberKey(57); box.liveNumberKey(57);
  assert.match(box.shown, /No existe/); box.fire(); assert.equal(box.played.length, 0);
  box.liveNumberKey(49); assert.equal(box.liveNumberKey(461), true); assert.equal(box.shown, '');
  box.fire(); assert.equal(box.played.length, 0);
});
test('without a typed number every key keeps its usual job', function () {
  var box = tv();
  assert.equal(box.liveNumberKey(13), false); assert.equal(box.liveNumberKey(461), false);
  box.X.playerMode = 'vod'; assert.equal(box.liveNumberKey(49), false);
  box.X.playerMode = 'live'; box.X.channelsOpen = true; assert.equal(box.liveNumberKey(49), false);
  box.X.channelsOpen = false; box.X.screen = 'search'; assert.equal(box.liveNumberKey(49), false);
});
test('the quality tag shows the picture being played, never a fixed 4K', function () {
  assert.doesNotMatch(css, /\.pi-uhd/);
  var box = { heightLabel: function (h) { return h >= 2000 ? '4K' : h + 'p'; }, xe: null };
  vm.createContext(box);
  vm.runInContext(cut('  function liveQualityText() {', '  function ao() {'), box);
  assert.equal(box.liveQualityText(), '');
  box.xe = { videoHeight: 720, readyState: 4 }; assert.equal(box.liveQualityText(), '720p');
  box.xe = { videoHeight: 1080, readyState: 0 }; assert.equal(box.liveQualityText(), '');
});
test('recent channels keep their logo', function () {
  var rule = /\.pc-recent-chip \.rc-logo \{([^}]*)\}/.exec(css)[1];
  assert.doesNotMatch(rule, /background:/);
});
test('up and down skip hidden channels like the channel keys do', function () {
  assert.doesNotMatch(app, /Kt\(X\.channel [-+] 1, !1\)/);
  assert.match(app, /if \(38 === t\)\s*return \(\s*stepLiveChannel\(-1, !1\),/);
});
test('the channel list opens on the channel being watched', function () {
  var row = { offsetTop: 97200, offsetHeight: 108 }, scrolled = null;
  row.parentNode = { scrollTop: 0, clientHeight: 780, offsetTop: 0 };
  var box = { X: { playerMode: 'live', channel: 900 }, Xe: { 900: row }, we: null, Se: { classList: { add: function () {} } },
    dr: function () {}, hr: function () {}, cr: function () {}, rt: function () {},
    smoothScroll: function (el, x, y) { scrolled = y; } };
  vm.createContext(box);
  vm.runInContext(cut('  function no() {', '  function ro() {') + 'no();', box);
  assert.ok(scrolled <= row.offsetTop && scrolled + 780 >= row.offsetTop + 108, String(scrolled));
});
test('marking a favourite refreshes the bar at once', function () {
  var refreshed = 0, box = { F: [{}], X: { screen: 'player', playerMode: 'live' }, liveFavoritesOnly: false,
    toggleLiveFavorite: function () { return true; }, Yt: function () {}, hr: function () {}, Qt: function () {},
    syncLiveFavoriteButtons: function () {}, ao: function () { refreshed++; } };
  vm.createContext(box);
  vm.runInContext(cut('  function toggleChannelFavoriteDirect(', '  /* El filtro de favoritos es global') + 'toggleChannelFavoriteDirect(0);', box);
  assert.equal(refreshed, 1);
  box.X.screen = 'home'; vm.runInContext('toggleChannelFavoriteDirect(0);', box); assert.equal(refreshed, 1);
});
test('list buttons and recents are spaced without flex gap (webOS 4)', function () {
  assert.match(css, /\.pc-toolbar-btn \+ \.pc-toolbar-btn \{\s*margin-left: 10px/);
  assert.match(css, /\.pc-recent-chip \{[^}]*margin-left: 10px/);
  assert.doesNotMatch(/\.pc-toolbar \{([^}]*)\}/.exec(css)[1], /gap/);
});
