import {
  getChildWilayaCodes,
  getParentWilayaCode,
  getWilayaCode,
  getWilayaName,
  normalizeName,
} from '@ecomassistant/shared';
import { z } from 'zod';
import prisma from '../../../config/db.config';

export interface Place {
  wilaya: string;
  commune: string;
}

export interface PlaceDeps {
  listCommunes: (wilayaCode: number) => Promise<string[]>;
  pickCommune: (written: string, communes: string[]) => Promise<string | null>;
}

const PICK_PROMPT = `You match a commune written by a customer in Algeria to the official list of communes of one wilaya.
Return the commune from the list that is the same place: another spelling, a short name, the old name or the Arabic name.
Return null when you are not sure, when two communes fit, or when it is only a neighbourhood. Never guess.`;

const PICK_SCHEMA = {
  type: 'object',
  properties: { commune: { type: 'string', nullable: true } },
  required: ['commune'],
};

const pickCommune: PlaceDeps['pickCommune'] = async (written, communes) => {
  // An AI that is down throws: the agent reads the message again later, and never calls a real commune unknown.
  // Loaded here: the client throws without a key, and most callers only need the names.
  const { callLLM } = await import('../clients/llm.client');
  const raw = await callLLM({
    systemPrompt: PICK_PROMPT,
    userMessage: JSON.stringify({ communes, customerWrote: written }),
    responseSchema: PICK_SCHEMA,
  });
  return z.object({ commune: z.string().nullable() }).parse(JSON.parse(raw)).commune;
};

const defaultDeps: PlaceDeps = {
  listCommunes: async (wilayaCode) =>
    (await prisma.commune.findMany({ where: { wilayaCode }, select: { name: true } })).map((c) => c.name),
  pickCommune,
};

/** The official commune and wilaya, or null when nobody is sure: then the customer is asked. */
export async function resolveCommune(
  commune: string,
  wilaya: string,
  deps: PlaceDeps = defaultDeps,
): Promise<Place | null> {
  const wilayaCode = getWilayaCode(wilaya);
  if (!wilayaCode) return null;

  const find = (name: string, list: string[]) => list.find((c) => normalizeName(c) === normalizeName(name));
  const primary = await deps.listCommunes(wilayaCode);
  const direct = find(commune, primary);
  if (direct) return { wilaya: getWilayaName(wilayaCode)!, commune: direct };

  // Customers and Shopify may still write the old 1–58 parent wilaya for a moved commune.
  const groups: Array<{ code: number; communes: string[] }> = [{ code: wilayaCode, communes: primary }];
  for (const childCode of getChildWilayaCodes(wilayaCode)) {
    const childCommunes = await deps.listCommunes(childCode);
    const inChild = find(commune, childCommunes);
    if (inChild) return { wilaya: getWilayaName(childCode)!, commune: inChild };
    groups.push({ code: childCode, communes: childCommunes });
  }

  const picked = await deps.pickCommune(
    commune,
    groups.flatMap((group) => group.communes),
  );
  // The AI may only pick from the list.
  if (!picked) return null;
  for (const group of groups) {
    const matched = find(picked, group.communes);
    if (matched) return { wilaya: getWilayaName(group.code)!, commune: matched };
  }
  return null;
}

export const findDeliveryCost = async (
  merchantId: string,
  wilaya: string,
  db: Pick<typeof prisma, 'wilayaDeliveryCost'> = prisma,
) => {
  const wilayaCode = getWilayaCode(wilaya);
  if (!wilayaCode) return null;
  const direct = await db.wilayaDeliveryCost.findUnique({
    where: { merchantId_wilayaCode: { merchantId, wilayaCode } },
  });
  if (direct) return direct;
  const parentCode = getParentWilayaCode(wilayaCode);
  if (!parentCode) return null;
  const parent = await db.wilayaDeliveryCost.findUnique({
    where: { merchantId_wilayaCode: { merchantId, wilayaCode: parentCode } },
  });
  return parent ? { ...parent, wilayaCode, wilaya: getWilayaName(wilayaCode)! } : null;
};

const readCommunes = () => prisma.commune.findMany({ select: { name: true, wilaya: true } });
let communes: Promise<{ name: string; wilaya: string }[]> | null = null;

/** Read once: the list only changes when `back` starts. A failed or empty read is not kept. */
const allCommunes = () =>
  (communes ??= readCommunes().then(
    (list) => {
      if (list.length === 0) communes = null;
      return list;
    },
    (err) => {
      communes = null;
      throw err;
    },
  ));

/** '' when the city is unknown, or when communes of several wilayas have this name. */
export const wilayaOfCity = async (city: string): Promise<string> => {
  if (!city) return '';
  const wilayaCode = getWilayaCode(city);
  if (wilayaCode) return getWilayaName(wilayaCode)!;
  const wilayas = new Set((await allCommunes()).filter((c) => normalizeName(c.name) === normalizeName(city)).map((c) => c.wilaya));
  return wilayas.size === 1 ? [...wilayas][0] : '';
};
