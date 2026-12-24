// Run once after ENCRYPTION_KEY is set: saves every Shopify token and delivery API key again with it.
// It can run twice: a secret that is already in the new format is left alone.
import prisma from '../src/config/db.config.js';
import { upgradeSecret } from '../src/lib/crypto.js';

// The key that was in the code. It protects nothing now: it is only here to read the old rows.
const OLD_KEY = 'temp_test_key_123';

const upgrade = (saved: string | null) => saved && upgradeSecret(saved, OLD_KEY);

async function main() {
  const shops = await prisma.shopifyConnection.findMany();
  const deliveries = await prisma.deliveryProviderConfig.findMany();
  // One transaction: if one secret cannot be read, nothing changes.
  await prisma.$transaction([
    ...shops.map(({ id, accessToken, refreshToken }) =>
      prisma.shopifyConnection.update({
        where: { id },
        data: { accessToken: upgradeSecret(accessToken, OLD_KEY), refreshToken: upgrade(refreshToken) },
      })),
    ...deliveries.map(({ id, apiId, apiToken }) =>
      prisma.deliveryProviderConfig.update({ where: { id }, data: { apiId: upgrade(apiId), apiToken: upgrade(apiToken) } })),
  ]);
  console.log(`Done: ${shops.length} Shopify connections, ${deliveries.length} delivery companies.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  // The config opened a Redis connection, which keeps the process alive.
  .finally(() => process.exit());
