import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { loaderOptions, PROTO_ROOT } from '../proto';

const ADDR = '127.0.0.1:50951';

describe('ToolService', () => {
  let server: grpc.Server | null;
  let client: any;

  before(async () => {
    const unused = [
      'DATABASE_URL', 'JWT_SECRET', 'JWT_EXPIRES_IN', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY',
      'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET',
    ];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      REDIS_URL: 'redis://127.0.0.1:1',
      REDIS_AUTO_CONNECT: 'false',
      ENCRYPTION_KEY: 'ab'.repeat(32),
      INTERNAL_API_KEY: 'right-key',
      TOOLS_GRPC_ADDR: ADDR,
      TOOLS_GRPC_ENABLED: 'true',
    });
    server = await (await import('../tool.server')).startToolServer();
    const proto = grpc.loadPackageDefinition(loadSync(join(PROTO_ROOT, 'tools/v1/tool.proto'), loaderOptions)) as any;
    client = new proto.ecomassistant.tools.v1.ToolService(ADDR, grpc.credentials.createInsecure());
  });

  // BullMQ keeps trying to reach Redis.
  after(() => {
    client?.close();
    server?.forceShutdown();
    setTimeout(() => process.exit(), 100);
  });

  const health = (key?: string) =>
    new Promise<string>((resolve) => {
      const metadata = new grpc.Metadata();
      if (key) metadata.set('authorization', `Bearer ${key}`);
      client.Health({}, metadata, (err: grpc.ServiceError | null, res: any) => resolve(err ? grpc.status[err.code] : res.status));
    });

  it('answers the right key only', async () => {
    assert.equal(await health('right-key'), 'STATUS_SERVING');
    for (const key of [undefined, 'wrong-key', 'right-key-and-more']) assert.equal(await health(key), 'PERMISSION_DENIED');
  });
});
