import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTextCharset } from './document.constants';

void test('text types declare UTF-8 so Vietnamese is not read as Windows-1252', () => {
  assert.equal(
    withTextCharset('text/markdown'),
    'text/markdown; charset=utf-8',
  );
  assert.equal(withTextCharset('text/plain'), 'text/plain; charset=utf-8');
  assert.equal(withTextCharset('TEXT/CSV'), 'TEXT/CSV; charset=utf-8');
});

void test('an explicit charset is preserved', () => {
  assert.equal(
    withTextCharset('text/plain; charset=iso-8859-1'),
    'text/plain; charset=iso-8859-1',
  );
  assert.equal(
    withTextCharset('text/markdown;charset=UTF-8'),
    'text/markdown;charset=UTF-8',
  );
});

void test('binary and structured types are unchanged', () => {
  assert.equal(withTextCharset('application/pdf'), 'application/pdf');
  assert.equal(withTextCharset('image/png'), 'image/png');
});

void test('missing or empty mime types are returned as given', () => {
  assert.equal(withTextCharset(undefined), undefined);
  assert.equal(withTextCharset(null), undefined);
  assert.equal(withTextCharset(''), '');
});
