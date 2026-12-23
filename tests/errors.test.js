import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainError } from '../tgcloud/lib/errors.js';

test('explainError identifies rate limits', () => {
  assert.match(explainError('groq: Groq HTTP 429'), /Rate limit/);
});

test('explainError identifies invalid keys', () => {
  assert.match(explainError('groq: Groq HTTP 401'), /API key/);
  assert.match(explainError('groq: Groq HTTP 403'), /API key/);
});

test('explainError identifies missing models', () => {
  assert.match(explainError('groq: Groq HTTP 404'), /Model or endpoint/);
});

test('explainError falls back to a generic hint', () => {
  assert.match(explainError('something else'), /Unexpected error/);
  assert.match(explainError('HTTP 500'), /HTTP error/);
});
