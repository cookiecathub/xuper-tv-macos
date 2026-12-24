'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8').replace(/\r\n/g, '\n');

/* `portal` maps a season id to its number of episodes; `seasons` is the list. */
function setup(portal, seasons, store) {
  var box = {
    store: store || {}, asked: [], shown: 0, now: 1e12, timers: [], fail: false,
    J: function (k, d) { return box.store[k] ? JSON.parse(box.store[k]) : d; },
    K: function (k, v) { box.store[k] = JSON.stringify(v); },
    P: function (method, payload, cb) {
      assert.equal(method, 'detail');
      box.asked.push(payload.contentId);
      if (box.fail) return cb(new Error('offline'));
      var list = [];
      for (var n = 1; n <= portal[payload.contentId]; n++) list.push({ id: payload.contentId + 'e' + n, number: n });
      cb(null, { item: {}, episodes: list, seasons: seasons });
    },
    setTimeout: function (fn, ms) { box.timers.push(fn); return box.timers.length; }, clearTimeout: function () {},
    document: { querySelectorAll: function () { return []; } }
  };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  var start = app.indexOf('  var ALERTS_KEY'), end = app.indexOf('  function openAlertsDialog(', start);
  assert.ok(start > 0 && end > start, 'missing the series alerts');
  vm.runInContext(app.slice(start, end), box);
  box.showAlerts = function () { box.shown++; };
  box.check = function () { box.now += 2 * 3600e3; box.checkAlerts(); };
  box.fresh = function () { return Array.from(box.freshAlerts()).map(function (r) { return r.title + ' | ' + r.fresh.text; }); };
  return box;
}
var show = { id: 's1', title: 'Sheriff Country T1', poster: 'p' };

test('turning alerts on is remembered and does not announce old episodes', function () {
  var portal = { s1: 10, s2: 3 }, seasons = [{ id: 's1', number: 1 }, { id: 's2', number: 2 }];
  var box = setup(portal, seasons);
  assert.equal(box.toggleAlert(show), true);
  assert.deepEqual(box.fresh(), []);
  var later = setup(portal, seasons, box.store);
  assert.equal(later.alertKey(show), 's1');
  later.check();
  assert.deepEqual(later.fresh(), []);
  assert.equal(later.toggleAlert(show), false);
  assert.equal(later.alertKey(show), '');
});

test('a new episode of the latest season is announced once', function () {
  var portal = { s1: 10, s2: 3 }, seasons = [{ id: 's1', number: 1 }, { id: 's2', number: 2 }];
  var box = setup(portal, seasons);
  box.toggleAlert(show);
  portal.s2 = 4;
  box.check();
  assert.deepEqual(box.fresh(), ['Sheriff Country | Temporada 2 · Episodio 4']);
  assert.equal(box.shown, 1);
  var reopened = setup(portal, seasons, box.store);
  assert.equal(reopened.fresh().length, 1, 'still pending if the app was closed before seeing it');
  reopened.clearFreshAlerts();
  reopened.check();
  assert.deepEqual(reopened.fresh(), []);
});

test('several new episodes and a new season are described', function () {
  var portal = { s1: 3 }, seasons = [{ id: 's1', number: 1 }];
  var box = setup(portal, seasons);
  box.toggleAlert(show);
  portal.s1 = 6;
  box.check();
  assert.deepEqual(box.fresh(), ['Sheriff Country | Temporada 1 · 3 episodios nuevos']);
  box.clearFreshAlerts();
  seasons.push({ id: 's2', number: 2 });
  portal.s2 = 1;
  box.check();
  assert.deepEqual(box.fresh(), ['Sheriff Country | Nueva temporada 2']);
});

test('the same series is recognised from any of its seasons', function () {
  var seasons = [{ id: 's1', number: 1 }, { id: 's2', number: 2 }];
  var box = setup({ s1: 10, s2: 3 }, seasons);
  box.toggleAlert(show);
  assert.equal(box.alertKey({ id: 's2', title: 'Sheriff Country T2' }), 's1');
  assert.equal(box.alertKey({ id: 'x', seasons: seasons }), 's1');
  assert.equal(box.alertKey({ id: 'x' }), '');
});

test('a failed or empty answer changes nothing and the portal is not asked too often', function () {
  var portal = { s1: 3 }, box = setup(portal, [{ id: 's1', number: 1 }]);
  box.toggleAlert(show);
  box.fail = true;
  box.check();
  box.fail = false;
  portal.s1 = 0;
  box.check();
  portal.s1 = 4;
  box.check();
  assert.deepEqual(box.fresh(), ['Sheriff Country | Temporada 1 · Episodio 4']);
  var asked = box.asked.length;
  box.checkAlerts();
  assert.equal(box.asked.length, asked);
});

test('the page button uses the stored choice and the app checks on start and return', function () {
  assert.match(app, /toggleAlert\(t\)/);
  assert.match(app, /alertKey\(n\)/);
  assert.ok(app.split('scheduleAlerts()').length >= 4, 'start, return and definition');
});

function fakeCard() {
  var card = { kids: [] };
  card.appendChild = function (el) { card.kids.push(el); el.parentNode = card; };
  card.removeChild = function (el) { card.kids.splice(card.kids.indexOf(el), 1); };
  card.querySelector = function (sel) {
    assert.equal(sel, '.new-badge');
    return card.kids[0] || null;
  };
  card.text = function () { return card.kids.map(function (k) { return k.text; }).join(); };
  return card;
}
function withCards(box, cards) {
  box.e = function (tag, cls, text) { return { cls: cls, text: text }; };
  box.document = { querySelectorAll: function () { return cards; } };
}

test('a card shows Nuevo when episodes arrive and keeps it until the series is opened', function () {
  var portal = { s1: 3 }, seasons = [{ id: 's1', number: 1 }], box = setup(portal, seasons);
  var card = fakeCard(), other = fakeCard();
  withCards(box, [card, other]);
  box.newBadge(card, show);
  box.newBadge(other, { id: 'x', title: 'Other' });
  box.toggleAlert(show);
  assert.equal(card.text(), '');
  portal.s1 = 4;
  box.check();
  assert.equal(card.text(), 'Nuevo', 'a card already on screen is updated');
  assert.equal(other.text(), '');
  box.clearFreshAlerts();
  var later = setup(portal, seasons, box.store), drawn = fakeCard();
  withCards(later, [drawn]);
  later.newBadge(drawn, show);
  later.newBadge(drawn);
  assert.equal(drawn.text(), 'Nuevo', 'closing the notice or the app keeps it, without duplicates');
  later.seenAlert(show);
  assert.equal(drawn.text(), '');
  assert.equal(setup(portal, seasons, later.store).isNewSeries(show), false);
});

test('the rotating banner and turning alerts off leave no old badge', function () {
  var portal = { s1: 3 }, box = setup(portal, [{ id: 's1', number: 1 }]), card = fakeCard();
  withCards(box, [card]);
  box.toggleAlert(show);
  portal.s1 = 4;
  box.check();
  box.newBadge(card, show);
  assert.equal(card.text(), 'Nuevo');
  box.newBadge(card, { id: 'x', title: 'Other' });
  assert.equal(card.text(), '');
  box.newBadge(card, show);
  box.toggleAlert(show);
  assert.equal(card.text(), '');
});

test('every catalogue card is marked and opening a series clears it', function () {
  ['newBadge(l, t)', 'newBadge(card, itemData)', 'newBadge(card, it)', 'newBadge(firstCard, nextItem)'].forEach(function (call) {
    assert.ok(app.indexOf(call) > 0, call);
  });
  assert.equal(app.split('newBadge(l, t)').length, 3, 'posters and banner');
  assert.match(app, /function ba\(e\) \{\n    seenAlert\(e\);/);
  assert.match(app, /function cn\(e\) \{\n    if \(e\) \{\n      seenAlert\(e\);/);
});

test('the notice loads its own posters because the screen loader never reaches it', function () {
  var start = app.indexOf('  function openAlertsDialog('), body = app.slice(start, app.indexOf('\n  }\n', start));
  assert.match(body, /row\.appendChild\(img\);\n\s+xLoadPoster\(img\);/);
});
