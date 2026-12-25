import { useResource } from './useResource.js';
import { useAuth } from './auth.jsx';
import { api, unwrap } from './api.js';

// The status includes a user's quota. Only share a request within that account.
// A single subscriber unmounting must not abort another component's request.
let cache;
export function aiStatus(account) {
  if (cache && cache.account === account) return cache.request;
  const request = unwrap(api.get('/ai/status')).catch((error) => {
    if (cache?.request === request) cache = undefined;
    throw error;
  });
  cache = { account, request };
  return request;
}
export function useAi() {
  const { user, status } = useAuth();
  const account = user?.id ?? null;
  const { data: result, error, reload } = useResource(async () => ({
    account, status: await aiStatus(account),
  }), [account], { enabled: status !== 'loading' });
  const data = result?.account === account ? result.status : null;
  return { available: !!data?.available, provider: data?.provider ?? null, quota: data?.quota ?? null, loaded: !!data, error, reload };
}
export const resetAiStatusCache = () => { cache = undefined; };
