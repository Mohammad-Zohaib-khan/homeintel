import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
process.env.NODE_ENV = 'test';
const { complete } = await import('../src/ai/gateway.js');

test('transient-only retry, deadline cancellation, breaker and half-open recovery', async () => {
  let attempts = 0;
  const provider = { name: 'fixture', complete: async () => {
    if (++attempts === 1) throw Object.assign(new Error('temporary'), { retryable: true });
    return { text: 'ok' };
  } };
  const options = { delay: 0, timeout: 25, cooldown: 100 };
  assert.equal((await complete(provider, {}, options)).attempts, 2);
  provider.complete = async () => { attempts++; throw new Error('unauthorized'); };
  await assert.rejects(complete(provider, {}, options), /unauthorized/);
  assert.equal(attempts, 3);
  let aborted = 0;
  provider.complete = ({ signal }) => new Promise(() => signal.addEventListener('abort', () => { aborted++; }));
  for (let n = 0; n < 3; n++) await assert.rejects(complete(provider, {}, options), { code: 'DEADLINE' });
  assert.equal(aborted, 6);
  await assert.rejects(complete(provider, {}, options), { code: 'CIRCUIT_OPEN' });
  await sleep(120);
  provider.complete = async () => ({ text: 'recovered' });
  assert.equal((await complete(provider, {}, options)).text, 'recovered');
});
