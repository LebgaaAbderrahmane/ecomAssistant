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

// Gemini at the network edge, so a test also counts the real calls.
let geminiRequests: string[] = [];
const geminiAnswers = (answer: { matches?: string[]; similar?: string[] }) => {
  const ranked = (ids: string[] = []) => ids.map((id, i) => ({ id, confidence: 0.9 - i / 10 }));
  const text = JSON.stringify({ matches: ranked(answer.matches), similar: answer.similar ?? [], isReference: false });
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    geminiRequests.push(String(init.body));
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
    geminiAnswers({ similar: ['p1'] });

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
    geminiAnswers({ similar: ['gone', 'a', 'b', 'c', 'd'] });

    const result = await search('Nike');

    assert.deepEqual(idsOf(result.data?.similar), ['a', 'b', 'c']);
  });

  it('gives Gemini the photo text, so it knows the kind of product', async () => {
    shopSells([{ id: 'p1', name: 'Adidas Runner' }]);
    geminiAnswers({ similar: ['p1'] });

    await search('Nike', { photo: 'a black running shoe with a white sole' });

    assert.equal(geminiRequests.length, 1);
    assert.match(geminiRequests[0], /a black running shoe with a white sole/);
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
    geminiAnswers({ matches: ['1', '2', '3', '4', '5', '6'] });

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
