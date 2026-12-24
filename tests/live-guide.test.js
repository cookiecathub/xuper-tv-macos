'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
var app = read('js/app.js');
var css = read('css/clean.css').replace(/\/\*[\s\S]*?\*\//g, '');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}
function run(box, code) { vm.createContext(box); vm.runInContext(code, box); return box; }
var fold = 'function o(e){return String(e).toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g,"");}';

test('a channel can be found by name or by number', function () {
  var box = run({ liveSearchText: '', liveFavoritesOnly: false,
    X: { adultEnabled: false, liveFavorites: {} }, isAdultLiveChannel: function (c) { return !!c.adult; },
    liveChannelKey: function (c) { return c.name; } }, fold + cut('  function isVisibleLiveChannel(', '  function toggleLiveFavorite('));
  var find = function (text) {
    box.liveSearchText = text;
    return [{ index: 10, name: 'ECDF' }, { index: 999, name: 'PAKAPAKA HD' }, { index: 40, name: 'Adn40' }, { index: 99, name: 'Oculto', adult: true }]
      .filter(box.isVisibleLiveChannel).map(function (c) { return c.name; }).join();
  };
  assert.equal(find('99'), 'PAKAPAKA HD');
  assert.equal(find(' 010 '), 'ECDF');
  assert.equal(find('40'), 'Adn40');
  assert.equal(find('paka'), 'PAKAPAKA HD');
  assert.equal(find(''), 'ECDF,PAKAPAKA HD,Adn40');
});
test('the search box takes the place of the recents and counts the channels', function () {
  var open = cut('  function openLiveChannelSearch(', '  function dr() {');
  assert.match(open, /recentHost\.parentNode\.insertBefore\(box, recentHost\)/);
  assert.match(css, /\.pc-searching \.pc-recent \{\s*display: none !important/);
  assert.match(css.slice(css.lastIndexOf('.pc-search-box {')).split('}')[0], /position: static !important/);
  var node = { textContent: '' };
  var box = run({ liveSearchCount: node, At: false }, cut('  function showSearchCount(', '  function openLiveChannelSearch('));
  box.showSearchCount(0); assert.equal(node.textContent, 'Sin resultados');
  box.showSearchCount(1); assert.equal(node.textContent, '1 canal');
  box.showSearchCount(23); assert.equal(node.textContent, '23 canales');
  box.liveSearchCount = null; box.showSearchCount(2);
});
test('categories are grouped and none is lost', function () {
  var list = vm.runInNewContext('DIRECTV_ESPN_CATEGORY={id:"espn",name:"DirecTV ESPN"};' +
    cut('var DEFAULT_LIVE_CATEGORIES = [', '  var Lt = DEFAULT_LIVE_CATEGORIES') + ';DEFAULT_LIVE_CATEGORIES');
  list = Array.prototype.slice.call(list).concat([{ id: 1, name: '☆ Desde Internet' }, { id: 2, name: 'Algo Nuevo' }]);
  var box = run({}, fold + cut('  var LIVE_COUNTRIES =', '  function rememberCategoryCount('));
  var groups = box.liveCategoryGroups(list), where = {}, total = 0;
  groups.forEach(function (g) { assert.ok(g.items.length); g.items.forEach(function (c) { total++; where[c.name] = g.title; }); });
  assert.equal(total, list.length);
  assert.equal(groups[0].items[0].name, 'Todos');
  assert.equal(where['Deportes'], 'Temas'); assert.equal(where['Algo Nuevo'], 'Temas');
  assert.equal(where['República Dominicana'], 'Países'); assert.equal(where['Perú'], 'Países');
  assert.equal(where['NBA PASS'], 'Eventos y pases'); assert.equal(where['EVENTOS PPV'], 'Eventos y pases');
  assert.equal(where['☆ Desde Internet'], where['Desde Internet']);
});
test('arrows move between category groups of different length', function () {
  var box = run({}, cut('  function categoryNeighbour(', '  function rememberCategoryCount('));
  var rows = [['a', 'b', 'c', 'd', 'e'], ['f'], ['g', 'h', 'i']];
  assert.equal(box.categoryNeighbour(rows, 0, 4, 'down'), 'f');
  assert.equal(box.categoryNeighbour(rows, 1, 0, 'down'), 'g');
  assert.equal(box.categoryNeighbour(rows, 2, 2, 'up'), 'f');
  assert.equal(box.categoryNeighbour(rows, 0, 4, 'right'), null);
  assert.equal(box.categoryNeighbour(rows, 0, 1, 'left'), 'a');
  assert.equal(box.categoryNeighbour(rows, 0, 1, 'up'), null);
});
test('a category remembers its channels once it has been opened', function () {
  var saved = 0, box = run({ Q: {}, $: 'k', K: function () { saved++; }, X: { adultEnabled: false },
    F: [{}, {}, { adult: true }], isAdultLiveChannel: function (c) { return !!c.adult; } },
    cut('  function rememberCategoryCount(', '  /* Fin: categorías de TV. */'));
  box.rememberCategoryCount(76188); assert.equal(box.Q.liveCounts[76188], 2); assert.equal(saved, 1);
  box.rememberCategoryCount(76188); assert.equal(saved, 1);
  box.F = []; box.rememberCategoryCount(5); assert.equal(box.Q.liveCounts[5], undefined);
});
test('recents skip hidden, repeated and missing channels', function () {
  var box = run({ X: { adultEnabled: false }, Q: { recentChannels: ['c', 'a', 'a', 'zz', 'x'] },
    F: [{ k: 'a' }, { k: 'x', adult: true }, { k: 'c' }], liveChannelKey: function (c) { return c.k; },
    isAdultLiveChannel: function (c) { return !!c.adult; } }, cut('  function recentLiveIndexes(', '  function renderRecentChannels('));
  assert.equal(Array.prototype.join.call(box.recentLiveIndexes()), '2,0');
});
test('the home guide shows channel numbers, fills the screen and keeps the button order', function () {
  assert.match(cut('  function Qt(t, currentChannel) {', '  function Jt() {'), /"row-num"/);
  assert.match(css.slice(css.indexOf('.live-list {')).split('}')[0], /height: 876px/);
  var fast = cut('var a = e("div", "live-fast")', '(re = e("div", "live-list scrollable"))');
  assert.match(fast, /a\.appendChild\(i\),\s*a\.appendChild\(r\),\s*a\.appendChild\(o\),\s*a\.appendChild\(c\)/);
  assert.equal((fast.match(/focusBelowFast\(\)/g) || []).length, 4);
});
function recentsBox() {
  var node = function (tag, cls, text) {
    var n = { cls: cls || '', kids: [], style: {}, textContent: text || '', appendChild: function (k) { n.kids.push(k); },
      classList: { contains: function (c) { return (' ' + n.cls + ' ').indexOf(' ' + c + ' ') >= 0; }, toggle: function () {} },
      querySelectorAll: function () { return n.kids.filter(function (k) { return k.classList.contains('live-recent-card'); }); } };
    return n;
  };
  var box = run({ e: node, a: function (n) { n.kids = []; }, X: { channel: 0, screen: 'home', focus: null },
    F: [{ k: 'a', name: 'A' }, { k: 'b', name: 'B' }], list: [0, 1], liveChannelKey: function (c) { return c.k; },
    recentLiveIndexes: function () { return Array.prototype.slice.call(box.list); }, bindMagicActivate: function () {},
    rt: function (n) { box.X.focus = n; }, document: { querySelector: function () { return null; } } },
    cut('  var homeRecentHost = null', '  function Qt(t, currentChannel) {') + 'function host(h){ setHomeRecentHost(h); renderHomeRecents(); }');
  box.node = node; return box;
}
test('recents are drawn again when the home page is rebuilt', function () {
  var box = recentsBox(), first = box.node('div', 'live-recent'), second = box.node('div', 'live-recent');
  box.host(first); assert.equal(first.querySelectorAll().length, 2);
  box.host(second); assert.equal(second.querySelectorAll().length, 2);
});
test('the focused recent stays focused when more pages arrive', function () {
  var box = recentsBox(), host = box.node('div', 'live-recent');
  box.host(host); box.X.focus = host.querySelectorAll()[1];
  box.F.unshift({ k: 'z', name: 'Z' }); box.list = [0, 1, 2]; box.renderHomeRecents();
  assert.equal(box.X.focus._key, 'b'); assert.ok(host.kids.indexOf(box.X.focus) > 0);
});
test('closing the search never leaves the focus on a hidden button', function () {
  var focused = null, box = run({ Se: null, X: { channel: 3, screen: 'player', channelsOpen: true }, liveSearchOpen: true, liveSearchInput: null,
    liveSearchCount: null, hr: function () {}, fr: function (n) { focused = 'row' + n; }, rt: function (n) { focused = n.id; },
    at: function (n) { return n.visible; } }, cut('  function closeLiveChannelSearch(', '  function showSearchCount('));
  box.closeLiveChannelSearch(); assert.equal(focused, 'row3');
  box.closeLiveChannelSearch({ id: 'home', visible: false }); assert.equal(focused, 'row3');
  box.closeLiveChannelSearch({ id: 'buscar', visible: true }); assert.equal(focused, 'buscar');
});
test('an unfinished list is not reported as no results', function () {
  var node = { textContent: '' }, box = run({ liveSearchCount: node, At: true }, cut('  function showSearchCount(', '  function openLiveChannelSearch('));
  box.showSearchCount(0); assert.equal(node.textContent, 'Buscando…');
  assert.match(cut('  function hr(t) {', '  var mr = ""'), /At\s*\? "Cargando canales…"/);
});
test('the list says which category is open and how many channels it has', function () {
  var box = run({ liveHead: { textContent: '' }, liveHeadCount: { textContent: '' }, Mt: { name: 'Deportes' }, liveFavoritesOnly: false,
    At: true, visibleLiveIndexes: function () { return [1, 2, 3]; } }, cut('  function updateLiveHead(', '  function homeLiveTitle('));
  box.updateLiveHead(); assert.equal(box.liveHead.textContent, 'Deportes'); assert.equal(box.liveHeadCount.textContent, '');
  box.At = false; box.updateLiveHead(); assert.equal(box.liveHeadCount.textContent, '3 canales');
  box.liveFavoritesOnly = true; box.visibleLiveIndexes = function () { return [1]; };
  box.updateLiveHead(); assert.equal(box.liveHead.textContent, 'Favoritos'); assert.equal(box.liveHeadCount.textContent, '1 canal');
});
test('the top bar and the guide are styled once and never rely on flex gap', function () {
  var shared = css.slice(css.indexOf('.home-tabs,\n.home-tabs.is-collapsed {'));
  assert.ok(shared.length < css.length / 4, 'the shared block is the last one');
  assert.doesNotMatch(shared, /\bgap:/);
  ['.home-notify', '.notify-item', '.live-list', '.live-row', '.pcat-grid'].forEach(function (sel) {
    var found = css.split('\n').filter(function (line) { return line === sel + ' {'; });
    assert.equal(found.length, 1, sel + ' appears ' + found.length);
  });
});
