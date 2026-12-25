import { setTimeout as sleep } from 'node:timers/promises';
import { operations } from '../services/operations.js';
import { env } from '../config/env.js';

const breakers = new Map();
const unavailable = (code) => Object.assign(new Error('Provider unavailable'), { code, retryable: true });

// Sole retry boundary for generation. Abort the transport as well as enforcing
// a wall-clock deadline for any adapter that fails to observe cancellation.
async function attempt(provider, request, timeout) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(unavailable('DEADLINE')); controller.abort(); }, timeout);
  });
  try {
    return await Promise.race([provider.complete({ ...request, signal: controller.signal, timeoutMs: timeout }), deadline]);
  } finally { clearTimeout(timer); }
}

export async function complete(provider, request, { timeout = env.AI_TIMEOUT_MS, cooldown = 30000, delay = 150 } = {}) {
  const stats = operations.ai;
  const state = breakers.get(provider.name) ?? { failures: 0, until: 0, probe: false };
  breakers.set(provider.name, state);
  if (state.probe || state.until > Date.now()) {
    stats.blocked++;
    throw unavailable('CIRCUIT_OPEN');
  }
  state.probe = state.until > 0;
  const started = performance.now();
  try {
    const maxAttempts = state.probe ? 1 : 2;
    for (let n = 1; n <= maxAttempts; n++) {
      stats.attempts++;
      try {
        const result = await attempt(provider, request, timeout);
        state.failures = state.until = 0;
        return { ...result, attempts: n };
      } catch (error) {
        if (!error.retryable || n === maxAttempts) throw error;
        stats.retries++;
        await sleep(delay + Math.floor(Math.random() * delay));
      }
    }
  } catch (error) {
    stats.failures++;
    if (error.retryable && ++state.failures >= 3) state.until = Date.now() + cooldown;
    throw error;
  } finally {
    state.probe = false;
    stats.ms += performance.now() - started;
  }
}
