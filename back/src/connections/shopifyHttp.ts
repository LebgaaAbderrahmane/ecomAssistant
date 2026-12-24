import axios, { type AxiosError, type AxiosInstance } from 'axios';

/** Safe to log: an axios error also holds the request, with the app secret and the tokens. */
export class ShopifyError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ShopifyError';
  }
}

// A page of 250 products can be slow.
const TIME_LIMIT_MS = 30_000;

export const toShopifyError = (err: AxiosError): ShopifyError => {
  const path = (err.config?.url ?? '').split('?')[0];
  const reason = err.response?.status ?? (err.code === 'ERR_CANCELED' ? 'no answer in time' : (err.code ?? 'no answer'));
  return new ShopifyError(`Shopify ${err.config?.method ?? 'request'} ${path} failed: ${reason}`, err.response?.status);
};

/** onUnauthorized runs when Shopify refuses the token. */
export const shopifyHttp = (onUnauthorized?: () => Promise<void>, timeLimitMs = TIME_LIMIT_MS): AxiosInstance => {
  const http = axios.create();
  // Not axios's own `timeout`: it does not stop an answer that starts and never ends.
  http.interceptors.request.use((config) => ({ ...config, signal: AbortSignal.timeout(timeLimitMs) }));
  http.interceptors.response.use(undefined, async (err: AxiosError) => {
    const safe = toShopifyError(err);
    if (safe.status === 401) await onUnauthorized?.();
    throw safe;
  });
  return http;
};
