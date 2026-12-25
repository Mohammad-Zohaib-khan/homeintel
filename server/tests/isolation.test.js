import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTestUri } from './helpers.js';

test('test connections reject the development port, supplied DB names, remote hosts and options', () => {
  for (const target of ['localhost:27018', '127.0.0.1:27019/homeintel', 'localhost:27019/?replicaSet=other',
    'example.org:27019', 'user@localhost:27019', '[::1]:27018', '127.0.0.1:0']) {
    assert.throws(() => validateTestUri('mongodb://' + target));
  }
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.doesNotThrow(() => validateTestUri('mongodb://' + host + ':27019/'));
  }
});
