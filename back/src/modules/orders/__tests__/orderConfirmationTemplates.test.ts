import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderConfirmationText } from '../orderConfirmation.templates';

const singleOrder = {
  items: [{ productName: 'Nike Air', optionLabel: '42 / Black', quantity: 2 }],
  totalAmount: 12500,
  currency: 'DZD',
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  address: 'cité 5 juillet, bt 4',
  clientName: 'Karim',
};

const multiOrder = {
  ...singleOrder,
  items: [
    { productName: 'Shoes', optionLabel: '42 / Black', quantity: 1 },
    { productName: 'Shirt', optionLabel: 'L', quantity: 2 },
  ],
};

const questions = [
  ['auto', 'Tconfirmi la commande, w tkhalles ki toslek?'],
  ['derdja', 'Tconfirmi la commande, w tkhalles ki toslek?'],
  ['french', 'Confirmez-vous cette commande, avec paiement à la livraison ?'],
  ['arabic', 'هل تؤكد هذا الطلب، مع الدفع عند الاستلام؟'],
];

describe('buildOrderConfirmationText', () => {
  for (const [language, question] of questions) {
    it(`ends with a yes/no COD question (${language})`, () => {
      const lines = buildOrderConfirmationText(singleOrder, language).join('\n').split('\n');

      assert.equal(lines.at(-1), question);
    });
  }

  for (const [language] of questions) {
    it(`shows the full address, and no empty place for a missing street (${language})`, () => {
      const text = buildOrderConfirmationText(singleOrder, language).join('\n');
      assert.ok(text.includes('cité 5 juillet, bt 4, Bab Ezzouar, Alger'));

      const noStreet = buildOrderConfirmationText({ ...singleOrder, address: null }, language).join('\n');
      assert.match(noStreet, / Bab Ezzouar, Alger/);
      assert.doesNotMatch(noStreet, /null|, ,/);
    });
  }

  it('does not print the quantity twice for a single-line order', () => {
    const darija = buildOrderConfirmationText(singleOrder, 'auto').join('\n');
    assert.match(darija, /2 Nike Air 42 \/ Black\?/);
    assert.doesNotMatch(darija, /x2/);

    const fr = buildOrderConfirmationText(singleOrder, 'french').join('\n');
    assert.match(fr, /Produit : Nike Air 42 \/ Black\nQuantité : 2/);
    assert.doesNotMatch(fr, /x2/);
  });

  it('lists all lines with options and omits separate quantity line for multi-line orders', () => {
    const darija = buildOrderConfirmationText(multiOrder, 'auto').join('\n');
    assert.match(darija, /3lina Shoes 42 \/ Black x1, Shirt L x2\?/);

    const fr = buildOrderConfirmationText(multiOrder, 'french').join('\n');
    assert.match(fr, /Produits : Shoes 42 \/ Black x1, Shirt L x2/);
    assert.doesNotMatch(fr, /Quantité/);

    const ar = buildOrderConfirmationText(multiOrder, 'arabic').join('\n');
    assert.match(ar, /المنتجات: Shoes 42 \/ Black x1, Shirt L x2/);
    assert.doesNotMatch(ar, /الكمية/);
  });
});
