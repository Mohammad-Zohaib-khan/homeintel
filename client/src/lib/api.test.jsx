import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import axios from 'axios';

// Replace only the transport. Both Axios instances and their interceptors are real.
const original = axios.defaults.adapter;
afterEach(() => {
  axios.defaults.adapter = original;
  vi.resetModules();
});
const reply = (data) => ({ status: 200, data: { data } });
function reject(config, status, code) {
  throw Object.assign(new Error(code), { config, response: { status, data: { error: { code, message: code } } } });
}

it('shares AI status within the current account and drops the quota when switching users', async () => {
  const adapter = axios.defaults.adapter = vi.fn()
    .mockResolvedValueOnce(reply({ quota: { used: 5 } }))
    .mockResolvedValueOnce(reply({ quota: null }))
    .mockResolvedValueOnce(reply({ quota: { used: 1 } }));
  const { aiStatus } = await import('./ai.js');
  const first = aiStatus('alice');
  expect(aiStatus('alice')).toBe(first);
  expect((await first).quota.used).toBe(5);
  expect((await aiStatus(null)).quota).toBeNull();
  expect((await aiStatus('bob')).quota.used).toBe(1);
  expect(adapter).toHaveBeenCalledTimes(3);
});

it('StrictMode bootstraps a guest once without any protected requests', async () => {
  const adapter = axios.defaults.adapter = vi.fn(async () => reply({ user: null }));
  const { AuthProvider, useAuth } = await import('./auth.jsx');
  function Status() { return <span>{useAuth().status}</span>; }
  render(<StrictMode><AuthProvider><Status /></AuthProvider></StrictMode>);
  expect(await screen.findByText('anon')).toBeInTheDocument();
  expect(adapter.mock.calls.map(([c]) => c.url)).toEqual(['/auth/session']);
});

it('shares CSRF and refresh across expired requests, then replays each request once', async () => {
  const calls = [];
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    if (config.url === '/auth/csrf') return reply({ csrfToken: 'first' });
    if (config.url === '/auth/refresh') {
      expect(config.headers.get('X-CSRF-Token')).toBe('first');
      return reply({});
    }
    if (!config._refreshed) reject(config, 401, 'TOKEN_EXPIRED');
    return reply(config.url);
  };
  const { api, unwrap } = await import('./api.js');
  const paths = ['/auth/session', '/reports'];
  expect(await Promise.all(paths.map((path) => unwrap(api.get(path))))).toEqual(paths);
  expect(calls).toEqual([...paths, '/auth/csrf', '/auth/refresh', ...paths]);
});

it('replaces an invalid CSRF token once, and never retries a rejected password or second factor', async () => {
  let csrf = 0;
  const calls = [];
  axios.defaults.adapter = async (config) => {
    if (config.url === '/auth/csrf') return reply({ csrfToken: String(++csrf) });
    calls.push([config.url, config.headers.get('X-CSRF-Token')]);
    if (config.url === '/reports') reject(config, 403, 'CSRF_INVALID');
    reject(config, 401, config.url.includes('mfa') ? 'MFA_INVALID' : 'INVALID_CREDENTIALS');
  };
  const { api } = await import('./api.js');
  await expect(api.post('/reports')).rejects.toMatchObject({ code: 'CSRF_INVALID' });
  await expect(api.post('/auth/change-password')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  await expect(api.post('/auth/mfa/login')).rejects.toMatchObject({ code: 'MFA_INVALID' });
  expect(calls).toEqual([['/reports', '1'], ['/reports', '2'], ['/auth/change-password', '2'], ['/auth/mfa/login', '2']]);
});

it('rejects after a failed rotation, signals expiry and does not replay protected writes', async () => {
  const calls = [];
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    if (config.url === '/auth/csrf') return reply({ csrfToken: 'csrf' });
    reject(config, 401, 'UNAUTHORIZED');
  };
  const { api, authEvents } = await import('./api.js');
  const expired = vi.fn();
  authEvents.addEventListener('expired', expired);
  await expect(api.post('/reports')).rejects.toMatchObject({ status: 401 });
  expect(expired).toHaveBeenCalledOnce();
  expect(calls).toEqual(['/auth/csrf', '/reports', '/auth/refresh']);
});
