import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderMessage } from '../orderMessage';

const order = {
  clientName: 'Karim',
  orderId: '1001',
  productName: 'Nike Air',
  totalAmount: 12500,
  wilaya: 'Alger',
};

describe('buildOrderMessage', () => {
  it('the default message ends with a yes/no COD question', () => {
    const lines = buildOrderMessage(undefined, order).split('\n');

    assert.equal(
      lines.at(-1),
      'Confirmez-vous cette commande, avec paiement à la livraison ? Répondez OUI ou NON.',
    );
  });

  it('the default message names the order', () => {
    const text = buildOrderMessage(undefined, order);

    assert.match(text, /Bonjour Karim,/);
    assert.match(text, /commande #1001 pour "Nike Air"/);
    assert.match(text, /Wilaya: Alger/);
    assert.doesNotMatch(text, /\{\w+\}/);
  });

  it("keeps the merchant's own template as written", () => {
    const text = buildOrderMessage('Salam {clientName}, commande {orderId}.', order);

    assert.equal(text, 'Salam Karim, commande 1001.');
  });
});
