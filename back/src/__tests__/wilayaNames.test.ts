import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getParentWilayaCode,
  getWilayaCode,
  toCarrierWilaya,
  wilayaCostMatrixSchema,
  WILAYAS,
} from '@ecomassistant/shared';

describe('getWilayaCode', () => {
  for (const [written, code] of [
    ['16', 16],
    ['06', 6],
    [' 31 ', 31],
    ['59', 59],
    ['69', 69],
    ['بجايه', 6],
    ['ورقله', 30],
    ['عين الدفلي', 44],
    ['اليزى', 33],
    ['الجزائر', 16],
    ['Béjaïa', 6],
    ['Aflou', 59],
    ['أفلو', 59],
    ['Barika', 60],
    ['بريكة', 60],
    ['Aïn Ouessara', 65],
    ['Ain Oussera', 65],
    ['عين وسارة', 65],
    ['Bou Saâda', 68],
    ['Boussaada', 68],
    ['بوسعادة', 68],
    ['El Abiodh Sidi Cheikh', 69],
    ['Labiodh Sidi Cheikh', 69],
    ['الأبيض سيدي الشيخ', 69],
  ] as const) {
    it(`"${written}" is ${code}`, () => assert.equal(getWilayaCode(written), code));
  }

  for (const written of ['0', '70', '160', '', 'Paris']) {
    it(`"${written}" is no wilaya`, () => assert.equal(getWilayaCode(written), undefined));
  }

  it('has all 69 wilayas and finds every one by its names and number', () => {
    assert.equal(WILAYAS.length, 69);
    for (const { code, name, nameAr } of WILAYAS) {
      assert.deepEqual([name, nameAr, String(code)].map(getWilayaCode), [code, code, code]);
    }
  });
});

describe('carrier wilaya fallback', () => {
  for (const [newWilaya, expectedCode, expectedName] of [
    ['Aflou', 3, 'Laghouat'],
    ['Barika', 5, 'Batna'],
    ['El Kantara', 7, 'Biskra'],
    ['Bir El Ater', 12, 'Tébessa'],
    ['El Aricha', 13, 'Tlemcen'],
    ['Ksar Chellala', 14, 'Tiaret'],
    ['Aïn Ouessara', 17, 'Djelfa'],
    ['Messaad', 17, 'Djelfa'],
    ['Ksar El Boukhari', 26, 'Médéa'],
    ['Bou Saâda', 28, "M'Sila"],
    ['El Abiodh Sidi Cheikh', 32, 'El Bayadh'],
  ] as const) {
    it(`maps ${newWilaya} to parent ${expectedCode} (${expectedName})`, () => {
      assert.equal(getParentWilayaCode(getWilayaCode(newWilaya)!), expectedCode);
      assert.deepEqual(toCarrierWilaya(newWilaya), { code: expectedCode, name: expectedName });
    });
  }

  it('keeps 1–58 wilayas unchanged', () => {
    assert.equal(getParentWilayaCode(16), undefined);
    assert.deepEqual(toCarrierWilaya('Alger'), { code: 16, name: 'Alger' });
    assert.equal(toCarrierWilaya('Paris'), undefined);
  });

  it('wilayaCostMatrixSchema accepts 69 and rejects 70', () => {
    assert.equal(
      wilayaCostMatrixSchema.safeParse([{ wilaya: 'El Abiodh Sidi Cheikh', wilayaCode: 69, cost: 1200 }]).success,
      true,
    );
    assert.equal(
      wilayaCostMatrixSchema.safeParse([{ wilaya: 'Unknown', wilayaCode: 70, cost: 1200 }]).success,
      false,
    );
  });
});

describe('the commune list', () => {
  // Read as text: the seed file writes to the database when it is imported.
  const source = readFileSync(join(import.meta.dirname, '../../prisma/seedCommunes.ts'), 'utf8');
  const communes = [...source.matchAll(/\{ name: (['"])(.+?)\1, wilaya: (['"])(.+?)\3, wilayaCode: (\d+) \}/g)].map(
    ([, , name, , wilaya, code]) => ({ name: name.replace("\\'", "'"), wilaya: wilaya.replace("\\'", "'"), code: Number(code) }),
  );

  it('has as many communes in each wilaya as the official count', () => {
    assert.equal(communes.length, 1541);
    const wrong = WILAYAS.map(({ code, name, communeCount }) => ({
      name,
      expected: communeCount,
      found: communes.filter((c) => c.code === code).length,
    })).filter(({ expected, found }) => expected !== found);
    assert.deepEqual(wrong, []);
  });

  it('puts Tabelbala in Béni Abbès and moved communes in their new wilayas', () => {
    assert.deepEqual(communes.filter((c) => c.name === 'Tabelbala'), [
      { name: 'Tabelbala', wilaya: 'Béni Abbès', code: 52 },
    ]);
    for (const [communeName, expectedWilaya, expectedCode] of [
      ['Aflou', 'Aflou', 59],
      ['Barika', 'Barika', 60],
      ['El Kantara', 'El Kantara', 61],
      ['Bir-El-Ater', 'Bir El Ater', 62],
      ['El Aricha', 'El Aricha', 63],
      ['Ksar Chellala', 'Ksar Chellala', 64],
      ['Ain Oussera', 'Aïn Ouessara', 65],
      ['Messaad', 'Messaad', 66],
      ['Ksar El Boukhari', 'Ksar El Boukhari', 67],
      ['Bou Saada', 'Bou Saâda', 68],
      ['Labiodh Sidi Cheikh', 'El Abiodh Sidi Cheikh', 69],
    ] as const) {
      assert.deepEqual(communes.filter((c) => c.name === communeName && c.code === expectedCode), [
        { name: communeName, wilaya: expectedWilaya, code: expectedCode },
      ]);
    }
  });

  it('has clean names and the right wilaya name for each code', () => {
    const wilayaNames = new Map(WILAYAS.map((w) => [w.code, w.name]));
    assert.deepEqual(communes.filter((c) => c.name !== c.name.trim() || c.name.includes('  ')), []);
    assert.deepEqual(communes.filter((c) => c.wilaya !== wilayaNames.get(c.code)), []);
  });
});
