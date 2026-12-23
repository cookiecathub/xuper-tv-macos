'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); };
var app = read('js/app.js');
var css = read('css/clean.css').replace(/\/\*[\s\S]*?\*\//g, '');

/* Last value of `prop` in the rules whose selector is exactly `selector`. */
function px(selector, prop) {
  var value = null;
  css.replace(/([^{}]+)\{([^}]*)\}/g, function (all, names, body) {
    if (names.split(',').map(function (n) { return n.trim(); }).indexOf(selector) < 0) return all;
    var m = new RegExp('(?:^|[;\\s])' + prop + ':\\s*(\\d+)px').exec(body);
    if (m) value = Number(m[1]);
    return all;
  });
  assert.notEqual(value, null, selector + ' ' + prop);
  return value;
}

test('the action buttons end before the seasons and suggestions begin', function () {
  assert.ok(px('.detail-left', 'top') + px('.detail-left', 'height') <= px('.detail-buttons', 'top'));
  assert.ok(px('.detail-buttons', 'top') + px('.detail-buttons', 'height') + 16 <= px('.detail-bottom', 'top'));
  assert.ok(px('.detail-bottom', 'top') + px('.detail-bottom', 'height') <= 1080);
});

test('seasons, episodes and suggestions fit without cutting the titles', function () {
  var related = px('.detail-related', 'height') + 14;
  assert.ok(related + px('.detail-grid', 'height') <= px('.detail-bottom', 'height'));
  var rails = px('.detail-seasons-rail', 'height') + 12 + px('.detail-episodes', 'height') + 14;
  assert.ok(rails + related + px('.detail-bottom.has-selectors .detail-grid', 'height') <= px('.detail-bottom', 'height'));
  [['', 58], ['.detail-bottom.has-selectors ', 30]].forEach(function (c) {
    var used = 4 + px(c[0] + '.detail-grid .poster', 'height') + 10 + px(c[0] + '.detail-grid .d-name', 'height');
    assert.equal(px(c[0] + '.detail-grid .d-name', 'height'), c[1]);
    assert.ok(used <= px(c[0] + '.detail-grid', 'height'), c[0] + used);
  });
});

test('the season summary is one more badge and lists are readable', function () {
  assert.match(app, /"detail-badge detail-badge-season"/);
  assert.doesNotMatch(app, /"detail-update"/);
  assert.match(app, /"has-selectors"/);
  assert.match(app, /"detail-badge detail-badge-country", spacedList\(n\.country\)/);
  assert.match(app, /spacedList\(n\.director\)/);
  assert.match(app, /spacedList\(n\.actors\)/);
});
