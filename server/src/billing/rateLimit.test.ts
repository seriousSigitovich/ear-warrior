import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWindowLimiter } from './rateLimit.js';

test('allows up to the limit inside the window, then refuses until the oldest hit leaves it', () => {
  let t = 0;
  const l = createWindowLimiter(3, 60_000, () => new Date(t));
  assert.deepEqual([l.take('a'), l.take('a'), l.take('a'), l.take('a')], [true, true, true, false]);
  t = 59_999;
  assert.equal(l.take('a'), false);
  t = 60_001;
  assert.equal(l.take('a'), true);
});

test('keys are counted apart', () => {
  const l = createWindowLimiter(1, 1000, () => new Date(0));
  assert.equal(l.take('a'), true);
  assert.equal(l.take('b'), true);
  assert.equal(l.take('a'), false);
});

test('old keys are forgotten so the map does not grow without end', () => {
  let t = 0;
  const l = createWindowLimiter(1, 1000, () => new Date(t));
  for (let i = 0; i < 50; i++) l.take(`k${i}`);
  t = 5000;
  l.take('fresh');
  assert.ok(l.size() <= 2, `size ${l.size()}`);
});
