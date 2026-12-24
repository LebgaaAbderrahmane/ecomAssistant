import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getWilayaCode, WILAYAS } from '@ecomassistant/shared';

describe('getWilayaCode', () => {
  for (const [written, code] of [
    ['16', 16],
    ['06', 6],
    [' 31 ', 31],
    ['بجايه', 6],
    ['ورقله', 30],
    ['عين الدفلي', 44],
    ['اليزى', 33],
    ['الجزائر', 16],
    ['Béjaïa', 6],
  ] as const) {
    it(`"${written}" is ${code}`, () => assert.equal(getWilayaCode(written), code));
  }

  for (const written of ['0', '59', '160', '', 'Paris']) {
    it(`"${written}" is no wilaya`, () => assert.equal(getWilayaCode(written), undefined));
  }

  it('every wilaya is found by its own names and number', () => {
    for (const { code, name, nameAr } of WILAYAS) {
      assert.deepEqual([name, nameAr, String(code)].map(getWilayaCode), [code, code, code]);
    }
  });
});

describe('the commune list', () => {
  // Read as text: the seed file writes to the database when it is imported.
  const source = readFileSync(join(import.meta.dirname, '../../prisma/seedCommunes.ts'), 'utf8');
  const communes = [...source.matchAll(/\{ name: (['"])(.+?)\1, wilaya: (['"])(.+?)\3, wilayaCode: (\d+) \}/g)].map(
    ([, , name, , wilaya, code]) => ({ name, wilaya: wilaya.replace("\\'", "'"), code: Number(code) }),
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

  it('puts Tabelbala in Béni Abbès', () => {
    assert.deepEqual(communes.filter((c) => c.name === 'Tabelbala'), [
      { name: 'Tabelbala', wilaya: 'Béni Abbès', code: 52 },
    ]);
  });

  it('has clean names and the right wilaya name for each code', () => {
    const wilayaNames = new Map(WILAYAS.map((w) => [w.code, w.name]));
    assert.deepEqual(communes.filter((c) => c.name !== c.name.trim() || c.name.includes('  ')), []);
    assert.deepEqual(communes.filter((c) => c.wilaya !== wilayaNames.get(c.code)), []);
  });
});
