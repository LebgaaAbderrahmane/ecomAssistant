import 'dotenv/config'
import { ConnectionOptions } from "bullmq";
import { createClient } from "redis";
import { resolveInternalUrl } from "./internal-url";

function env(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) throw new Error(`Missing required env var: ${key}`);
  return value;
}

const isDev = env('NODE_ENV', 'development') === 'development';

const MAKE_SECRET = `node -p "crypto.randomBytes(32).toString('hex')"`;

/** A secret with no fallback. The public one from the code or the docs is refused. */
function secret(key: string, publicValue: string, allowedInDev = false): string {
  const value = env(key);
  if (value === publicValue && !(allowedInDev && isDev)) {
    throw new Error(`${key} is a public value. Make a private one with: ${MAKE_SECRET}`);
  }
  return value;
}

function encryptionKey(): Buffer {
  const value = env('ENCRYPTION_KEY');
  if (!/^[0-9a-f]{64}$/i.test(value)) {
    throw new Error(`ENCRYPTION_KEY must be 64 hex characters. Make one with: ${MAKE_SECRET}`);
  }
  return Buffer.from(value, 'hex');
}

const openwaUrl = env('OPENWA_URL', 'http://localhost:2785').trim();
const internalUrl = env('INTERNAL_URL', 'http://back:3000').trim();

export const config = {
  port: Number(env('API_PORT', '3000')),
  nodeEnv: env('NODE_ENV', 'development'),
  databaseUrl: env('DATABASE_URL'),
  redisUrl: env('REDIS_URL', 'redis://redis:6379'),
  isDev,
  JWT_SECRET: env('JWT_SECRET'),
  JWT_EXPIRES_IN: env('JWT_EXPIRES_IN'),
  encryptionKey: encryptionKey(),
  openwaUrl,
  // Changing these two means a new OpenWA key and a new WhatsApp pairing, so dev may keep the old ones.
  openwaApiKey: secret('OPENWA_API_KEY', 'dev-admin-key', true),
  openwaWebhookSecret: secret('OPENWA_WEBHOOK_SECRET', 'whsec_dev', true),
  appUrl: env('APP_URL', 'http://localhost:3000').trim(),
  internalUrl: resolveInternalUrl(openwaUrl, internalUrl),
  agentGrpcAddr: env('AGENT_GRPC_ADDR', 'agent:50052'),
  internalApiKey: secret('INTERNAL_API_KEY', 'dev-internal-key'),
  toolsGrpcAddr: env('TOOLS_GRPC_ADDR', '0.0.0.0:50051'),
  toolsGrpcEnabled: env('TOOLS_GRPC_ENABLED', 'true') !== 'false',
  chargily: {
    baseUrl: env('CHARGILY_BASE_URL'),
    publicKey: env('CHARGILY_PUBLIC_KEY'),
    privateKey: env('CHARGILY_PRIVATE_KEY'),
  },
  googleClientId: env('GOOGLE_CLIENT_ID'),
  googleClientSecret: env('GOOGLE_CLIENT_SECRET'),
  frontendUrl: env('FRONTEND_URL', 'http://localhost:5173'),
  googleCallbackUrl: env('GOOGLE_CALLBACK_URL', 'http://localhost:3000/auth/google/callback'),
};


export const redisConnection: ConnectionOptions = {
  url: config.redisUrl
};


export const redis = createClient({
  url: config.redisUrl,
});

redis.on("error", (err) => {
  console.error("Redis error:", err);
});

const autoConnectRedis = process.env.REDIS_AUTO_CONNECT !== "false";

if (autoConnectRedis) {
  redis.connect()
    .then(() => console.log("Redis connected"))
    .catch((err) => console.error("Redis connection failed:", err));
}