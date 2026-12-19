// Fake shop for the real-back agent evals (ecom_agent/turn_evals/real_back.py). Dev only, fake data.
// Safe to run many times: every row has a fixed id or unique key and is upserted.
// Run: docker compose exec back ./node_modules/.bin/tsx prisma/seedEvalShop.ts
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const MERCHANT_ID = 'eval-merchant';

const products = [
  { id: 'eval-nike', name: 'Nike Air Max', price: 12000, category: 'chaussures' },
  { id: 'eval-casio', name: 'Montre Casio', price: 4500, category: 'montres' },
  { id: 'eval-hoodie', name: 'Hoodie Adidas', price: 6000, category: 'vetements' },
];

// Wilaya names and codes as in the shared WILAYAS / seedCommunes.ts, so the commune check in back finds them.
const wilayas = [
  { wilaya: 'Oran', wilayaCode: 31, cost: 600, communes: ['Bir El Djir', 'Es Senia'] },
  { wilaya: 'Alger', wilayaCode: 16, cost: 400, communes: ['Bab Ezzouar'] },
];

async function main() {
  await prisma.merchant.upsert({
    where: { id: MERCHANT_ID },
    update: {},
    create: { id: MERCHANT_ID, email: 'eval-shop@example.test', name: 'Eval Merchant', shopName: 'Eval Shop', isVerified: true },
  });

  await prisma.agentConfig.upsert({
    where: { merchantId: MERCHANT_ID },
    update: { isActive: true },
    create: { merchantId: MERCHANT_ID, followUpDelays: [], isActive: true },
  });

  // back only tells the agent about a new order when the session looks connected.
  // shortcut: the session id is fake, so every WhatsApp send fails and is logged; replies are still saved.
  await prisma.whatsAppSession.upsert({
    where: { merchantId: MERCHANT_ID },
    update: { status: 'connected' },
    create: { merchantId: MERCHANT_ID, sessionId: 'eval-session-not-real', status: 'connected' },
  });

  for (const p of products) {
    const data = { name: p.name, price: p.price, category: p.category, stockStatus: 'in_stock', agentEnabled: true };
    await prisma.product.upsert({
      where: { id: p.id },
      update: data,
      create: { id: p.id, merchantId: MERCHANT_ID, platformProductId: p.id, images: [], variants: [], ...data },
    });
  }

  for (const w of wilayas) {
    await prisma.wilayaDeliveryCost.upsert({
      where: { merchantId_wilayaCode: { merchantId: MERCHANT_ID, wilayaCode: w.wilayaCode } },
      update: { wilaya: w.wilaya, cost: w.cost },
      create: { merchantId: MERCHANT_ID, wilaya: w.wilaya, wilayaCode: w.wilayaCode, cost: w.cost },
    });
    for (const name of w.communes) {
      await prisma.commune.upsert({
        where: { name_wilaya: { name, wilaya: w.wilaya } },
        update: {},
        create: { name, wilaya: w.wilaya, wilayaCode: w.wilayaCode },
      });
    }
  }

  console.log(`Seeded eval shop for merchant ${MERCHANT_ID}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
