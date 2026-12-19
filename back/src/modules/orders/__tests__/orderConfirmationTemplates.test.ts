import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderConfirmationText } from '../orderConfirmation.templates';

const order = {
  productName: 'Nike Air',
  quantity: 1,
  totalAmount: 12500,
  currency: 'DZD',
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  clientName: 'Karim',
};

const questions = [
  ['auto', 'Tconfirmi la commande, w tkhalles ki toslek?'],
  ['ar-dz', 'Tconfirmi la commande, w tkhalles ki toslek?'],
  ['darija', 'Tconfirmi la commande, w tkhalles ki toslek?'],
  ['fr', 'Confirmez-vous cette commande, avec paiement à la livraison ?'],
  ['ar', 'هل تؤكد هذا الطلب، مع الدفع عند الاستلام؟'],
];

describe('buildOrderConfirmationText', () => {
  for (const [language, question] of questions) {
    it(`ends with a yes/no COD question (${language})`, () => {
      const lines = buildOrderConfirmationText(order, language).join('\n').split('\n');

      assert.equal(lines.at(-1), question);
    });
  }
});
