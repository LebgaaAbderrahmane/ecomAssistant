import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../../../config/db.config';
import { findDeliveryCost, resolveCommune, wilayaOfCity } from '../tools/places';

const LISTS: Record<number, string[]> = {
  5: ['Batna', 'Arris'],
  6: ['Akbou', 'Sidi-Aich', 'Bejaia'],
  16: ['Bir Touta', 'Bologhine Ibnou Ziri', 'Djasr Kasentina', 'Cheraga'],
  19: ['El Eulma'],
  28: ["M'Sila"],
  59: ['Aflou', 'Brida'],
  60: ['Barika', 'Bitam'],
};

const withAi = (answer: string | null) => {
  const asked: string[] = [];
  return {
    asked,
    deps: {
      listCommunes: async (code: number) => LISTS[code] ?? [],
      pickCommune: async (written: string) => {
        asked.push(written);
        return answer;
      },
    },
  };
};

describe('resolveCommune', () => {
  for (const [commune, wilaya, expected] of [
    ['akbou', 'Bejaia', { commune: 'Akbou', wilaya: 'Béjaïa' }],
    ['Sidi Aïch', 'béjaïa', { commune: 'Sidi-Aich', wilaya: 'Béjaïa' }],
    ['El Eulma', 'Setif', { commune: 'El Eulma', wilaya: 'Sétif' }],
    ['Birtouta', 'Alger', { commune: 'Bir Touta', wilaya: 'Alger' }],
    ['Chéraga', 'الجزائر', { commune: 'Cheraga', wilaya: 'Alger' }],
    ['Msila', 'Msila', { commune: "M'Sila", wilaya: "M'Sila" }],
  ] as const) {
    it(`${commune}, ${wilaya}: found without the AI`, async () => {
      const { deps, asked } = withAi(null);
      assert.deepEqual(await resolveCommune(commune, wilaya, deps), expected);
      assert.deepEqual(asked, []);
    });
  }

  it('another name of the same place: the AI picks it from the list', async () => {
    const { deps } = withAi('Djasr Kasentina');
    assert.deepEqual(await resolveCommune('Gué de Constantine', 'Alger', deps), {
      commune: 'Djasr Kasentina',
      wilaya: 'Alger',
    });
  });

  it('the AI is not sure, or invents a commune: null, so the customer is asked', async () => {
    assert.equal(await resolveCommune('centre ville', 'Alger', withAi(null).deps), null);
    assert.equal(await resolveCommune('centre ville', 'Alger', withAi('Centre Ville').deps), null);
  });

  it('an unknown wilaya: null', async () => {
    assert.equal(await resolveCommune('Akbou', 'Paris', withAi('Akbou').deps), null);
  });

  it('resolves a commune in a new wilaya directly', async () => {
    const { deps, asked } = withAi(null);
    assert.deepEqual(await resolveCommune('Brida', 'Aflou', deps), { commune: 'Brida', wilaya: 'Aflou' });
    assert.deepEqual(asked, []);
  });

  it('resolves a moved commune when the customer still writes its old parent wilaya', async () => {
    const { deps, asked } = withAi(null);
    assert.deepEqual(await resolveCommune('Barika', 'Batna', deps), { commune: 'Barika', wilaya: 'Barika' });
    assert.deepEqual(asked, []);
  });
});

describe('findDeliveryCost', () => {
  const fakeDb = (rows: Record<number, { wilayaCode: number; wilaya: string; cost: number }>) => ({
    wilayaDeliveryCost: {
      findUnique: async ({ where }: { where: { merchantId_wilayaCode: { wilayaCode: number } } }) =>
        rows[where.merchantId_wilayaCode.wilayaCode] ?? null,
    } as any,
  });

  it('uses the new wilaya cost when configured', async () => {
    const db = fakeDb({
      3: { wilayaCode: 3, wilaya: 'Laghouat', cost: 800 },
      59: { wilayaCode: 59, wilaya: 'Aflou', cost: 950 },
    });
    const found = await findDeliveryCost('m1', 'Aflou', db);
    assert.deepEqual(found, { wilayaCode: 59, wilaya: 'Aflou', cost: 950 });
  });

  it('falls back to the parent wilaya cost when the new wilaya has none yet', async () => {
    const db = fakeDb({
      3: { wilayaCode: 3, wilaya: 'Laghouat', cost: 800 },
    });
    const found = await findDeliveryCost('m1', 'Aflou', db);
    assert.deepEqual(found, { wilayaCode: 59, wilaya: 'Aflou', cost: 800 });
  });

  it('returns null when neither the new wilaya nor its parent has a cost', async () => {
    const found = await findDeliveryCost('m1', 'Aflou', fakeDb({}));
    assert.equal(found, null);
  });
});

describe('wilayaOfCity', () => {
  it('reads the commune list once, also for cities asked at the same moment', async () => {
    const list = [
      { name: 'Es Senia', wilaya: 'Oran' },
      { name: 'Akbou', wilaya: 'Béjaïa' },
      { name: 'El Hassi', wilaya: 'Sétif' },
      { name: 'El Hassi', wilaya: 'Khenchela' },
    ];
    // The first read fails, the second finds a database that is not seeded yet: neither is kept.
    const answers = [() => assert.fail('no database'), () => []];
    let reads = 0;
    Object.defineProperty(prisma, 'commune', {
      value: { findMany: async () => (answers[reads++] ?? (() => list))() },
      configurable: true,
    });

    await assert.rejects(wilayaOfCity('Es Senia'), /no database/);
    assert.equal(await wilayaOfCity('Es Senia'), '');
    assert.deepEqual(await Promise.all(['es senia', 'Akbou', 'El Hassi', 'Nowhere'].map(wilayaOfCity)), ['Oran', 'Béjaïa', '', '']);
    assert.equal(await wilayaOfCity('Akbou'), 'Béjaïa');
    assert.equal(reads, 3);
  });
});
