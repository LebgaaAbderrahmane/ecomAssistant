import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { shopifyHttp } from '../shopifyHttp';

describe('shopifyHttp', () => {
  it('an error that is logged shows no secret, and a refused token is reported', async () => {
    const server = createServer((_req, res) => res.writeHead(401).end('{}'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/admin/oauth/access_token`;
    let refused = 0;
    const http = shopifyHttp(async () => void refused++);

    const err = await http.post(url, { client_secret: 'top-secret', refresh_token: 'top-secret' }, { headers: { 'X-Shopify-Access-Token': 'top-secret' } }).catch((e) => e);
    server.close();

    const logged = inspect(err, { depth: 10, showHidden: true });
    assert.match(logged, /access_token failed: 401/);
    assert.doesNotMatch(logged, /top-secret/);
    assert.equal(refused, 1);
  });
});
