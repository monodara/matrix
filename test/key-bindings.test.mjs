import test from 'node:test';
import assert from 'node:assert/strict';
import { modeFromKeyEvent, categoryFilterFromKeyEvent } from '../src/key-bindings.js';

const ev = (key, code = 'Digit' + key, shiftKey = false) => ({ key, code, shiftKey });

test('裸 1–4 只切换模式，不设置粒子类别过滤', () => {
  for (const [digit, mode] of [['1', 'DAY'], ['2', 'NIGHT'], ['3', 'GEOMETRY'], ['4', 'MATRIX']]) {
    assert.equal(modeFromKeyEvent(ev(digit)), mode);
    assert.deepEqual(categoryFilterFromKeyEvent(ev(digit)), { active: false, value: null });
  }
});

test('裸 0 / 5–9 仍按原习惯过滤类别，9 取消过滤', () => {
  for (const digit of ['0', '5', '6', '7', '8']) {
    assert.equal(modeFromKeyEvent(ev(digit)), null);
    assert.deepEqual(categoryFilterFromKeyEvent(ev(digit)), { active: true, value: Number(digit) });
  }
  assert.deepEqual(categoryFilterFromKeyEvent(ev('9')), { active: true, value: null });
});

test('Shift+1–4 用于过滤对应类别，不再切换模式', () => {
  for (const digit of ['1', '2', '3', '4']) {
    assert.equal(modeFromKeyEvent(ev('!', 'Digit' + digit, true)), null);
    assert.deepEqual(categoryFilterFromKeyEvent(ev('!', 'Digit' + digit, true)), {
      active: true, value: Number(digit)
    });
  }
});

test('非数字键不触发模式或过滤', () => {
  for (const e of [ev('p', 'KeyP'), ev('m', 'KeyM'), ev('x', 'KeyX'), ev('a', 'KeyA')]) {
    assert.equal(modeFromKeyEvent(e), null);
    assert.equal(categoryFilterFromKeyEvent(e).active, false);
  }
});
