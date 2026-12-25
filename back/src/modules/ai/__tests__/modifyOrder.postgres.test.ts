// Real Postgres tests for transactional modifyOrder, including concurrent races.
// Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const { TEST_DATABASE_URL } = process.env;

describe('modifyOrder on real Postgres', { skip: !TEST_DATABASE_URL }, () => {
  let prisma: (typeof import('../../../config/db.config'))['default'];
  let executeTool: (typeof import('../tools/registry'))['executeTool'];
  const createdMerchants: string[] = [];

  before(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    process.env.GEMINI_API_KEY_1 ??= 'test-key';
    prisma = (await import('../../../config/db.config')).default;
    ({ executeTool } = await import('../tools/registry'));
  });

  after(async () => {
    if (prisma && createdMerchants.length > 0) {
      await prisma.order.deleteMany({ where: { merchantId: { in: createdMerchants } } });
      await prisma.merchant.deleteMany({ where: { id: { in: createdMerchants } } });
      await prisma.$disconnect();
    }
  });

  const makeFixture = async () => {
    const tag = randomUUID().slice(0, 8);
    const merchant = await prisma.merchant.create({
      data: { email: `m-${tag}@test.local`, name: 'M', shopName: 'Shop' },
    });
    createdMerchants.push(merchant.id);
    const customer = await prisma.customer.create({
      data: { merchantId: merchant.id, phone: `2135${tag}`, name: 'Client' },
    });
    await prisma.wilayaDeliveryCost.createMany({
      data: [
        { merchantId: merchant.id, wilaya: 'Oran', wilayaCode: 31, cost: 600 },
        { merchantId: merchant.id, wilaya: 'Alger', wilayaCode: 16, cost: 400 },
      ],
    });
    await prisma.commune.upsert({
      where: { name_wilaya: { name: 'Es Senia', wilaya: 'Oran' } },
      update: {},
      create: { name: 'Es Senia', wilaya: 'Oran', wilayaCode: 31 },
    });
    await prisma.commune.upsert({
      where: { name_wilaya: { name: 'Bab Ezzouar', wilaya: 'Alger' } },
      update: {},
      create: { name: 'Bab Ezzouar', wilaya: 'Alger', wilayaCode: 16 },
    });

    const shoes = await prisma.product.create({
      data: {
        merchantId: merchant.id,
        platformProductId: `sh-${tag}`,
        name: 'Baskets Puma',
        price: 9500,
        currency: 'DZD',
        images: [],
        optionNames: ['Size', 'Color'],
        variants: [
          { id: 'v42', title: '42 / Black', option1: '42', option2: 'Black', price: '9500', inventory_management: 'shopify', inventory_quantity: 5 },
          { id: 'v43', title: '43 / Black', option1: '43', option2: 'Black', price: '9500', inventory_management: 'shopify', inventory_quantity: 3 },
          { id: 'v44', title: '44 / Black', option1: '44', option2: 'Black', price: '11000', inventory_management: 'shopify', inventory_quantity: 0, inventory_policy: 'deny' },
        ],
      },
    });
    const jacket = await prisma.product.create({
      data: {
        merchantId: merchant.id,
        platformProductId: `jk-${tag}`,
        name: 'Veste Zara',
        price: 7000,
        currency: 'DZD',
        images: [],
        optionNames: ['Size'],
        variants: [
          { id: 'vm', title: 'M', option1: 'M', price: '7000', inventory_management: 'shopify', inventory_quantity: 5 },
          { id: 'vxl', title: 'XL', option1: 'XL', price: '8500', inventory_management: 'shopify', inventory_quantity: 4 },
        ],
      },
    });
    const eurProduct = await prisma.product.create({
      data: {
        merchantId: merchant.id,
        platformProductId: `eu-${tag}`,
        name: 'Import Bag',
        price: 50,
        currency: 'EUR',
        images: [],
        variants: [],
      },
    });
    const websiteHidden = await prisma.product.create({
      data: {
        merchantId: merchant.id,
        platformProductId: `wh-${tag}`,
        name: 'Vintage Jacket',
        price: 9999,
        currency: 'DZD',
        images: [],
        variants: [],
        available: false,
        agentEnabled: false,
        stockStatus: 'out_of_stock',
      },
    });

    const order = await prisma.order.create({
      data: {
        merchantId: merchant.id,
        customerId: customer.id,
        platformOrderId: `ORD-${tag}`,
        wilaya: 'Oran',
        commune: 'Es Senia',
        address: 'rue 1',
        deliveryCost: 600,
        totalAmount: 10100,
        currency: 'DZD',
        status: 'CONFIRMED',
        items: {
          create: [
            {
              productId: shoes.id,
              productName: shoes.name,
              variantId: 'v42',
              optionLabel: '42 / Black',
              quantity: 1,
              unitPrice: 9500,
              position: 0,
            },
          ],
        },
      },
      include: { items: { orderBy: { position: 'asc' } } },
    });

    return { merchant, customer, shoes, jacket, eurProduct, websiteHidden, order };
  };

  it('serializes two parallel modifyOrder calls (items + wilaya) and saves the exact total every time', async () => {
    for (let round = 0; round < 8; round += 1) {
      const { merchant, customer, shoes, jacket, order } = await makeFixture();
      const base = { orderId: order.id, merchantId: merchant.id, customerId: customer.id };

      // Call A: add Veste Zara XL (+8500) and raise shoes to 2 (+9500) => +18000 on lines.
      // Call B: move delivery from Oran (600) to Alger (400) => -200 on delivery.
      // Expected final total: 10100 + 18000 - 200 = 27900.
      const [resA, resB] = await Promise.all([
        executeTool('modifyOrder', {
          ...base,
          items: [
            { productId: shoes.id, variantId: 'v42', quantity: 2 },
            { productId: jacket.id, variantId: 'vxl', quantity: 1 },
          ],
        }),
        executeTool('modifyOrder', {
          ...base,
          wilaya: 'Alger',
          commune: 'Bab Ezzouar',
          address: 'rue 9',
        }),
      ]);

      assert.equal(resA.success, true, `round ${round} A failed: ${resA.error}`);
      assert.equal(resB.success, true, `round ${round} B failed: ${resB.error}`);

      const saved = await prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      assert.equal(saved.wilaya, 'Alger', `round ${round}`);
      assert.equal(saved.commune, 'Bab Ezzouar', `round ${round}`);
      assert.equal(saved.address, 'rue 9', `round ${round}`);
      assert.equal(saved.deliveryCost, 400, `round ${round}`);
      assert.equal(saved.totalAmount, 27900, `round ${round} wrong total`);
      assert.deepEqual(
        saved.items.map((i) => [i.productId, i.variantId, i.quantity, i.unitPrice]),
        [
          [shoes.id, 'v42', 2, 9500],
          [jacket.id, 'vxl', 1, 8500],
        ],
        `round ${round}`,
      );
    }
  });

  it('keeps saved line price even when catalog price moved or product is gone, and checks stock on raise or new line', async () => {
    const { merchant, customer, shoes, jacket, order } = await makeFixture();
    const base = { orderId: order.id, merchantId: merchant.id, customerId: customer.id };

    // Catalog raises v42 price to 15000 and marks it sold out.
    await prisma.product.update({
      where: { id: shoes.id },
      data: {
        variants: [
          { id: 'v42', title: '42 / Black', option1: '42', option2: 'Black', price: '15000', inventory_management: 'shopify', inventory_quantity: 0, inventory_policy: 'deny' },
          { id: 'v43', title: '43 / Black', option1: '43', option2: 'Black', price: '10500', inventory_management: 'shopify', inventory_quantity: 2 },
        ],
      },
    });

    // Raising v42 fails OUT_OF_STOCK.
    const raised = await executeTool('modifyOrder', {
      ...base,
      items: [{ productId: shoes.id, variantId: 'v42', quantity: 2 }],
    });
    assert.equal(raised.success, false);
    assert.equal(raised.errorCode, 'OUT_OF_STOCK');

    // Keeping v42 at qty 1 while adding jacket M (7000) succeeds and keeps v42 at its saved 9500.
    const kept = await executeTool('modifyOrder', {
      ...base,
      items: [
        { productId: shoes.id, variantId: 'v42', quantity: 1 },
        { productId: jacket.id, variantId: 'vm', quantity: 1 },
      ],
    });
    assert.equal(kept.success, true);
    assert.equal(kept.data?.totalAmount, 17100);
    assert.equal((kept.data?.items as any[])[0].unitPrice, 9500);
    assert.equal((kept.data?.items as any[])[1].unitPrice, 7000);
  });

  it('lets a website line with null variantId and unavailable product stay, go down, or be removed, keeping discount and delivery floor', async () => {
    const { merchant, customer, jacket, websiteHidden } = await makeFixture();
    // Website order: 2 Vintage Jacket @ 5000 + 600 delivery - 7000 coupon = 3600.
    const webOrder = await prisma.order.create({
      data: {
        merchantId: merchant.id,
        customerId: customer.id,
        platformOrderId: `WEB-${randomUUID().slice(0, 6)}`,
        wilaya: 'Oran',
        commune: 'Es Senia',
        address: 'rue 2',
        deliveryCost: 600,
        totalAmount: 3600,
        currency: 'DZD',
        status: 'PENDING',
        items: {
          create: [
            {
              productId: websiteHidden.id,
              productName: 'Vintage Jacket',
              variantId: null,
              optionLabel: 'L',
              quantity: 2,
              unitPrice: 5000,
              position: 0,
            },
          ],
        },
      },
    });
    const base = { orderId: webOrder.id, merchantId: merchant.id, customerId: customer.id };

    // Going down from 2 to 1: 3600 - 5000 = -1400 -> clamped at deliveryCost (600).
    const down = await executeTool('modifyOrder', {
      ...base,
      items: [{ productId: websiteHidden.id, quantity: 1 }],
    });
    assert.equal(down.success, true);
    assert.equal(down.data?.totalAmount, 600);
    assert.equal((down.data?.items as any[])[0].optionLabel, 'L');
    assert.equal((down.data?.items as any[])[0].unitPrice, 5000);

    // Raising the unavailable website line is refused.
    const up = await executeTool('modifyOrder', {
      ...base,
      items: [{ productId: websiteHidden.id, quantity: 3 }],
    });
    assert.equal(up.success, false);
    assert.equal(up.errorCode, 'NOT_FOUND');

    // Removing the website line and replacing with Jacket M (7000): 600 - 5000 + 7000 = 2600.
    const swapped = await executeTool('modifyOrder', {
      ...base,
      items: [{ productId: jacket.id, variantId: 'vm', quantity: 1 }],
    });
    assert.equal(swapped.success, true);
    assert.equal(swapped.data?.totalAmount, 2600);
  });

  it('refuses a mixed currency line and leaves the order untouched', async () => {
    const { merchant, customer, shoes, eurProduct, order } = await makeFixture();
    const res = await executeTool('modifyOrder', {
      orderId: order.id,
      merchantId: merchant.id,
      customerId: customer.id,
      items: [
        { productId: shoes.id, variantId: 'v42', quantity: 1 },
        { productId: eurProduct.id, quantity: 1 },
      ],
    });
    assert.equal(res.success, false);
    assert.equal(res.errorCode, 'INVALID_ARGUMENT');
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
    assert.equal(saved.items.length, 1);
  });

  it('applies a repeat once, and returns ORDER_CHANGED when the order is not the one seen', async () => {
    const { merchant, customer, shoes, jacket, order } = await makeFixture();
    const base = { orderId: order.id, merchantId: merchant.id, customerId: customer.id };
    const expected = {
      items: [{ productId: shoes.id, variantId: 'v42', quantity: 1, unitPrice: 9500 }],
      wilaya: 'Oran', commune: 'Es Senia', address: 'rue 1', deliveryCost: 600,
    };

    const first = await executeTool('modifyOrder', {
      ...base,
      items: [
        { productId: shoes.id, variantId: 'v42', quantity: 1 },
        { productId: jacket.id, variantId: 'vm', quantity: 1 },
      ],
      expected,
    });
    assert.equal(first.success, true);
    assert.equal(first.data?.totalAmount, 17100);

    // Same exact request sent a second time (retry of a lost response): applied once, succeeds.
    const repeat = await executeTool('modifyOrder', {
      ...base,
      items: [
        { productId: shoes.id, variantId: 'v42', quantity: 1 },
        { productId: jacket.id, variantId: 'vm', quantity: 1 },
      ],
      expected,
    });
    assert.equal(repeat.success, true);
    assert.equal(repeat.data?.totalAmount, 17100);

    // A different change on the old lines: refused with ORDER_CHANGED.
    const stale = await executeTool('modifyOrder', {
      ...base,
      items: [{ productId: shoes.id, variantId: 'v43', quantity: 1 }],
      expected,
    });
    assert.equal(stale.success, false);
    assert.equal(stale.errorCode, 'ORDER_CHANGED');
    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
    assert.equal(saved.items.length, 2);
  });

  const seen = (order: any) => ({
    items: order.items.map((i: any) => ({
      productId: i.productId, variantId: i.variantId, quantity: i.quantity, unitPrice: i.unitPrice,
    })),
    wilaya: order.wilaya,
    commune: order.commune,
    address: order.address ?? '',
    deliveryCost: order.deliveryCost,
  });

  it('does not take the "No answer" mark for a change of the order', async () => {
    const { merchant, customer, shoes, order } = await makeFixture();
    const expected = seen(order);
    await prisma.order.update({ where: { id: order.id }, data: { noAnswerAt: new Date() } });
    await prisma.order.update({ where: { id: order.id }, data: { noAnswerAt: null } });

    const res = await executeTool('modifyOrder', {
      orderId: order.id,
      merchantId: merchant.id,
      customerId: customer.id,
      items: [{ productId: shoes.id, variantId: 'v43', quantity: 1 }],
      expected,
    });
    assert.equal(res.success, true, res.error);
    assert.equal(res.data?.currency, 'DZD');
  });

  it('takes 30 changes at once without losing any', async () => {
    const { merchant, customer, order } = await makeFixture();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        executeTool('modifyOrder', {
          orderId: order.id,
          merchantId: merchant.id,
          customerId: customer.id,
          wilaya: i % 2 ? 'Alger' : 'Oran',
          commune: i % 2 ? 'Bab Ezzouar' : 'Es Senia',
          address: `rue ${i + 2}`,
        }),
      ),
    );
    assert.deepEqual(results.filter((r) => !r.success).map((r) => r.error), []);
  });

  it('keeps the saved line with the told price when two lines differ only in price', async () => {
    const { merchant, customer, shoes, order } = await makeFixture();
    await prisma.orderItem.create({
      data: {
        orderId: order.id, productId: shoes.id, productName: shoes.name, variantId: 'v42',
        optionLabel: '42 / Black', quantity: 1, unitPrice: 8000, position: 1,
      },
    });
    await prisma.order.update({ where: { id: order.id }, data: { totalAmount: 18100 } });

    const res = await executeTool('modifyOrder', {
      orderId: order.id,
      merchantId: merchant.id,
      customerId: customer.id,
      items: [{ productId: shoes.id, variantId: 'v42', quantity: 1, unitPrice: 8000 }],
    });
    assert.equal(res.success, true, res.error);
    assert.equal(res.data?.totalAmount, 8600);
  });

  it('createOrder gives each shop its own short numbers, also for orders at the same moment', async () => {
    const [a, b] = [await makeFixture(), await makeFixture()];
    const order = async ({ merchant, customer, shoes }: typeof a, idempotencyKey: string) => {
      const conversation = await prisma.conversation.upsert({
        where: { merchantId_customerId: { merchantId: merchant.id, customerId: customer.id } },
        update: {},
        create: { merchantId: merchant.id, customerId: customer.id },
      });
      const result = await executeTool(
        'createOrder',
        {
          merchantId: merchant.id, customerId: customer.id, conversationId: conversation.id,
          items: [{ productId: shoes.id, variantId: 'v42', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', address: 'rue 1',
        },
        { idempotencyKey },
      );
      assert.equal(result.success, true, result.error);
    };
    await order(a, 'k0');
    await Promise.all(['k1', 'k2', 'k3', 'k1'].map((key) => order(a, key)));
    await order(b, 'k1');

    const numbers = async ({ merchant }: typeof a) =>
      (await prisma.order.findMany({ where: { merchantId: merchant.id, platformOrderId: { startsWith: 'AGENT-' } } }))
        .map((o) => o.orderNumber).sort();
    assert.deepEqual(await numbers(a), ['C-1', 'C-2', 'C-3', 'C-4']);
    assert.deepEqual(await numbers(b), ['C-1']);
  });
});

