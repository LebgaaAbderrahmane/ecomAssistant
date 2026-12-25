import type { Product } from '@prisma/client';
import { z } from 'zod';
import prisma from '../../../config/db.config';
import { callLLM } from '../clients/llm.client';
import { FOR_SALE } from './suggestionHelpers';

const CATALOG_LIMIT = 200;

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  variants: unknown;
}

// ─── LLM product matching (stage: catalog search) ───────────────────────
// The matcher does three things in a single call:
//   1. Finds catalog IDs that match the query (the actual search).
//   2. Picks close products to offer when nothing matches.
//   3. Classifies whether the query names a concrete product at all
//      (isReference=false) or merely points at something previously
//      discussed — "the black one", "this one", "hadak" (isReference=true).
// That classification is what allows us to ask "which product do you mean?"
// ONLY when the reference cannot be resolved from conversation context —
// never to second-guess a concrete product request that came up empty.

const ProductMatchSchema = z.object({
  matches: z.array(
    z.object({
      id: z.string(),
      confidence: z.number(),
    }),
  ),
  // Plain ids, closest first: a short answer keeps the call fast.
  similar: z.array(z.string()).default([]),
  isReference: z.boolean().default(false),
});

const PRODUCT_MATCH_SYSTEM_PROMPT = `You are a product matcher for an e-commerce store. Given a product catalog and a customer search query, return a JSON object with three fields:

1. "matches": an array of matching product IDs ranked by relevance (most relevant first).
2. "similar": only when "matches" is empty, up to 5 IDs of products the customer could buy instead (closest first). They must be the same kind of product, or serve the same use: another brand of running shoe for a Nike running shoe, another watch for a Rolex. A shared brand, material, color or price alone is not enough. If nothing is close, return an empty array.
3. "isReference": a boolean — true if the query does NOT name a concrete product but instead points to something already discussed in the conversation (e.g. "the black one", "this one", "the large one", "hadak", "celui-ci", "the second one"). A query that names a product type, brand, or model (e.g. "iphone 15", "cargo", "sac noir") is NOT a reference.

Rules:
- Only return product IDs that exist in the provided catalog.
- Do not invent or hallucinate product IDs.
- Do not generate any customer-facing text.
- "matches" come from the search query alone. A photo description never adds a match: use it only to choose "similar".
- If nothing matches, return an empty "matches" array.
- Decide "isReference" from the query wording alone, independent of whether matches exist.`;

const PRODUCT_MATCH_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          confidence: { type: 'number' },
        },
        required: ['id', 'confidence'],
      },
    },
    similar: { type: 'array', items: { type: 'string' } },
    isReference: { type: 'boolean' },
  },
  required: ['matches', 'similar', 'isReference'],
};

export async function buildProductCatalog(merchantId: string): Promise<CatalogEntry[]> {
  const products = await prisma.product.findMany({
    where: { merchantId, ...FOR_SALE },
    select: {
      id: true,
      name: true,
      description: true,
      variants: true,
    },
    take: CATALOG_LIMIT,
    orderBy: { createdAt: 'desc' },
  });
  return products;
}

export async function matchProductsWithLLM(
  catalog: CatalogEntry[],
  query: string,
  photo?: string,
): Promise<{ ids: string[]; similarIds: string[]; isReference: boolean }> {
  const photoLine = photo ? `\nPhoto description (for "similar" only): ${photo}` : '';
  // Short numbers stand for the real ids: Gemini is slow to write long ones.
  const numbered = catalog.map((product, i) => ({ ...product, id: String(i + 1) }));
  const realIds = (numbers: string[]) => [...new Set(numbers)].flatMap((n) => catalog[Number(n) - 1]?.id ?? []);
  const userMessage = `Catalog:\n${JSON.stringify(numbered)}\n\nSearch query: ${query}${photoLine}`;

  const raw = await callLLM({
    systemPrompt: PRODUCT_MATCH_SYSTEM_PROMPT,
    userMessage,
    responseSchema: PRODUCT_MATCH_SCHEMA,
  });

  let parsed: z.infer<typeof ProductMatchSchema>;
  try {
    const json = JSON.parse(raw);
    parsed = ProductMatchSchema.parse(json);
  } catch {
    console.warn('[searchHelpers] LLM product match response was invalid, treating as no matches');
    return { ids: [], similarIds: [], isReference: false };
  }

  return {
    ids: realIds(parsed.matches.sort((a, b) => b.confidence - a.confidence).map((m) => m.id)),
    similarIds: realIds(parsed.similar),
    isReference: parsed.isReference,
  };
}

export async function fetchProductsByIds(
  merchantId: string,
  ids: string[],
): Promise<Product[]> {
  if (ids.length === 0) return [];

  const products = await prisma.product.findMany({
    where: { id: { in: ids }, merchantId, ...FOR_SALE },
  });

  // Preserve LLM rank order
  const productMap = new Map(products.map((p) => [p.id, p]));
  return ids
    .map((id) => productMap.get(id))
    .filter((p): p is Product => Boolean(p));
}
