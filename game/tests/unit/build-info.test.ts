/** Title screen build label (src/app/build-info.ts): the label format, the fallbacks, and that nothing throws. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILD, makeBuild } from '../../src/app/build-info';

test('label = v<version> . Alpha . build <sha> . <date>', () => {
  const b = makeBuild({ version: '0.2.0', sha: 'abc1234', date: '2026-11-14' });
  assert.equal(b.label, 'v0.2.0 \u00b7 Alpha \u00b7 build abc1234 \u00b7 2026-11-14');
  assert.equal(b.channel, 'alpha');
  assert.equal(b.version, '0.2.0');
});

test('no define (tsx / node:test): a safe fallback, never a throw', () => {
  assert.match(BUILD.label, /^v0\.2\.0 \u00b7 Alpha \u00b7 build dev \u00b7 \d{4}-\d{2}-\d{2}$/);
  for (const bad of [undefined, null, {}, { version: 3, sha: '', date: null }, { sha: '   ' }]) {
    const b = makeBuild(bad as never);
    assert.match(b.label, /^v\d+\.\d+\.\d+ \u00b7 Alpha \u00b7 build \S+ \u00b7 \S+$/);
  }
});

test('an overlong or padded field is trimmed to a short label', () => {
  const b = makeBuild({ version: ' 1.0.0 ', sha: 'x'.repeat(200), date: '2026-01-02' });
  assert.equal(b.version, '1.0.0');
  assert.equal(b.sha.length, 40);
});
