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
  ['auto', 'Tconfirmi la commande, w tkhalles ki toslek? Jawbni b "wah" ola "la".'],
  ['ar-dz', 'Tconfirmi la commande, w tkhalles ki toslek? Jawbni b "wah" ola "la".'],
  ['darija', 'Tconfirmi la commande, w tkhalles ki toslek? Jawbni b "wah" ola "la".'],
  ['fr', 'Confirmez-vous cette commande, avec paiement à la livraison ? Répondez OUI ou NON.'],
  ['ar', 'هل تؤكد هذا الطلب، مع الدفع عند الاستلام؟ أجب بـ«نعم» أو «لا».'],
];

describe('buildOrderConfirmationText', () => {
  for (const [language, question] of questions) {
    it(`ends with a yes/no COD question (${language})`, () => {
      const lines = buildOrderConfirmationText(order, language).join('\n').split('\n');

      assert.equal(lines.at(-1), question);
    });
  }
});
