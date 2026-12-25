import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The tool registry loads the Gemini client, which throws without a key. This fake key is never sent anywhere.
process.env.GEMINI_API_KEY_1 ??= 'test-key';
const { default: prisma } = await import('../../../config/db.config');
const { executeTool } = await import('../tools/registry');

type ShopProduct = { id: string; name: string; stockStatus?: string };

const realProduct = Object.getOwnPropertyDescriptor(prisma, 'product');
const realFetch = globalThis.fetch;

// A shop in memory. It knows only the filters searchProducts uses.
const shopSells = (products: ShopProduct[]) => {
  const rows = products.map((p) => ({
    merchantId: 'm1', description: '', price: 4500, currency: 'DZD', stockStatus: 'in_stock',
    images: [], variants: [], optionNames: [], ...p,
  }));
  Object.defineProperty(prisma, 'product', {
    configurable: true,
    writable: true,
    value: {
      findMany: async ({ where, take }: { where: Record<string, any>; take?: number }) =>
        rows
          .filter((p) => !where.name || p.name.toLowerCase().includes(where.name.contains.toLowerCase()))
          .filter((p) => !where.id || where.id.in.includes(p.id))
          .slice(0, take),
    },
  });
};

// Gemini at the network edge, so a test also counts the real calls. It answers with the ids it was sent, found by product name.
let geminiRequests: string[] = [];
const geminiAnswers = (answer: { matches?: string[]; similar?: string[] }) => {
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const prompt: string = JSON.parse(String(init.body)).contents[0].parts[0].text;
    geminiRequests.push(prompt);
    const catalog = JSON.parse(prompt.split('\n')[1]) as Array<{ id: string; name: string }>;
    const sentId = (name: string) => catalog.find((p) => p.name === name)?.id ?? name;
    const text = JSON.stringify({
      matches: (answer.matches ?? []).map((name, i) => ({ id: sentId(name), confidence: 0.9 - i / 10 })),
      similar: (answer.similar ?? []).map(sentId),
      isReference: false,
    });
    return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] });
  }) as typeof fetch;
};

const search = (product: string, extra: Record<string, unknown> = {}) =>
  executeTool('searchProducts', { product, merchantId: 'm1', conversationId: 'conv1', ...extra });
const idsOf = (list: unknown) => (list as Array<{ id: string }>).map((p) => p.id);

beforeEach(() => {
  geminiRequests = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realProduct) Object.defineProperty(prisma, 'product', realProduct);
  else delete (prisma as unknown as Record<string, unknown>).product;
});

describe('searchProducts with no match', () => {
  it('sends the close products, with one Gemini call', async () => {
    shopSells([{ id: 'p1', name: 'Adidas Runner' }, { id: 'p2', name: 'Casio Watch' }]);
    geminiAnswers({ similar: ['Adidas Runner'] });

    const result = await search('Nike');

    assert.equal(result.outcome, 'NOT_FOUND');
    assert.deepEqual(idsOf(result.data?.similar), ['p1']);
    assert.equal((result.data?.similar as any[])[0].price, 4500);
    assert.equal(geminiRequests.length, 1);
  });

  it('offers at most 3 products, and only ones in stock', async () => {
    shopSells([
      { id: 'gone', name: 'Puma Runner', stockStatus: 'out_of_stock' },
      { id: 'a', name: 'Adidas Runner' },
      { id: 'b', name: 'Reebok Runner' },
      { id: 'c', name: 'Fila Runner' },
      { id: 'd', name: 'Kappa Runner' },
    ]);
    geminiAnswers({ similar: ['Puma Runner', 'Adidas Runner', 'Reebok Runner', 'Fila Runner', 'Kappa Runner'] });

    const result = await search('Nike');

    assert.deepEqual(idsOf(result.data?.similar), ['a', 'b', 'c']);
  });

  it('gives Gemini the photo text, so it knows the kind of product', async () => {
    shopSells([{ id: 'p1', name: 'Adidas Runner' }]);
    geminiAnswers({ similar: ['Adidas Runner'] });

    await search('Nike', { photo: 'a black running shoe with a white sole' });

    assert.equal(geminiRequests.length, 1);
    assert.match(geminiRequests[0], /a black running shoe with a white sole/);
  });
});

describe('the ids Gemini writes', () => {
  // Gemini writes about 15 tokens for a real id, and that alone made the search seconds slower.
  it('are short numbers, not the real product ids', async () => {
    shopSells([{ id: 'cm4x8k2q0001308jv3h2e5abc', name: 'Adidas Runner' }]);
    geminiAnswers({ similar: ['Adidas Runner'] });

    const result = await search('Nike');

    assert.deepEqual(idsOf(result.data?.similar), ['cm4x8k2q0001308jv3h2e5abc']);
    assert.doesNotMatch(geminiRequests[0], /cm4x8k2q0001308jv3h2e5abc/);
  });

  it('are ignored when no product has them', async () => {
    shopSells([{ id: 'p1', name: 'Adidas Runner' }]);
    geminiAnswers({ matches: ['99'], similar: ['98', 'Adidas Runner'] });

    const result = await search('Nike');

    assert.equal(result.outcome, 'NOT_FOUND');
    assert.deepEqual(idsOf(result.data?.similar), ['p1']);
  });
});

describe('a number Gemini writes twice', () => {
  it('gives the product once', async () => {
    shopSells([{ id: 'p1', name: 'Adidas Runner' }]);
    geminiAnswers({ similar: ['Adidas Runner', 'Adidas Runner'] });

    const result = await search('Nike');

    assert.deepEqual(idsOf(result.data?.similar), ['p1']);
  });
});

describe('searchProducts with matches', () => {
  const six = ['1', '2', '3', '4', '5', '6'].map((id) => ({ id, name: `Summer shirt ${id}` }));

  it('says there are more when a name search is cut at 5', async () => {
    shopSells(six);
    geminiAnswers({});

    const result = await search('Summer');

    assert.equal((result.data?.products as unknown[]).length, 5);
    assert.equal(result.data?.more, true);
    assert.equal(geminiRequests.length, 0);
  });

  it('says there are more when the Gemini matches are cut at 5', async () => {
    shopSells(six);
    geminiAnswers({ matches: six.map((p) => p.name) });

    const result = await search('chemise');

    assert.equal((result.data?.products as unknown[]).length, 5);
    assert.equal(result.data?.more, true);
  });

  it('says nothing about more when all the matches are sent', async () => {
    shopSells(six.slice(0, 2));

    const result = await search('Summer');

    assert.equal((result.data?.products as unknown[]).length, 2);
    assert.equal(result.data?.more, false);
  });
});
