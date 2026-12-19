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

export const toShopifyError = (err: AxiosError): ShopifyError => {
  const path = (err.config?.url ?? '').split('?')[0];
  const reason = err.response?.status ?? err.code ?? 'no answer';
  return new ShopifyError(`Shopify ${err.config?.method ?? 'request'} ${path} failed: ${reason}`, err.response?.status);
};

/** onUnauthorized runs when Shopify refuses the token. */
export const shopifyHttp = (onUnauthorized?: () => Promise<void>): AxiosInstance => {
  const http = axios.create();
  http.interceptors.response.use(undefined, async (err: AxiosError) => {
    const safe = toShopifyError(err);
    if (safe.status === 401) await onUnauthorized?.();
    throw safe;
  });
  return http;
};
