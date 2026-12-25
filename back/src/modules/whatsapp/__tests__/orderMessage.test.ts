import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildOrderMessage } from '../orderMessage';

const oneItemOrder = {
  clientName: 'Karim',
  orderId: '1001',
  items: [{ productName: 'Nike Air', optionLabel: '42 / Black', quantity: 2 }],
  totalAmount: 12500,
  currency: 'DZD',
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  address: 'cité 5 juillet, bt 4',
  waitsForAnswer: true,
};

const multiItemOrder = {
  ...oneItemOrder,
  items: [
    { productName: 'Shoes', optionLabel: '42 / Black', quantity: 1 },
    { productName: 'Shirt', optionLabel: 'L', quantity: 2 },
  ],
};

describe('buildOrderMessage', () => {
  it('the default message ends with a yes/no COD question', () => {
    const lines = buildOrderMessage(undefined, oneItemOrder).split('\n');

    assert.equal(
      lines.at(-1),
      'Confirmez-vous cette commande, avec paiement à la livraison ?',
    );
  });

  it('the default message lists all lines with options and quantities', () => {
    const single = buildOrderMessage(undefined, oneItemOrder);
    assert.match(single, /Bonjour Karim,/);
    assert.match(single, /commande #1001 pour "Nike Air 42 \/ Black x2"/);
    assert.match(single, /Adresse: cité 5 juillet, bt 4, Bab Ezzouar, Alger\n/);
    assert.doesNotMatch(single, /\{\w+\}/);

    const multi = buildOrderMessage(undefined, multiItemOrder);
    assert.match(multi, /commande #1001 pour "Shoes 42 \/ Black x1, Shirt L x2"/);
  });

  it('the address leaves out what the store did not send', () => {
    const text = (order: object) => buildOrderMessage('{address}', { ...oneItemOrder, ...order });

    assert.equal(text({ address: null }), 'Bab Ezzouar, Alger');
    assert.equal(text({ address: ' ', commune: '' }), 'Alger');
    assert.equal(text({ address: null, commune: '', wilaya: '' }), '-');
    assert.equal(text({ address: "rue $& 5" }), 'rue $& 5, Bab Ezzouar, Alger');
  });

  it('a template with {quantity} never prints the quantity twice for one line and gives total pieces for many lines', () => {
    const tpl = 'Commande: {productName} | Qté: {quantity}';

    assert.equal(
      buildOrderMessage(tpl, oneItemOrder),
      'Commande: Nike Air 42 / Black | Qté: 2',
    );
    assert.equal(
      buildOrderMessage(tpl, multiItemOrder),
      'Commande: Shoes 42 / Black x1, Shirt L x2 | Qté: 3',
    );
  });

  it('a paid order asks nothing, even with a merchant template', () => {
    const text = buildOrderMessage('Vous confirmez ?', { ...oneItemOrder, waitsForAnswer: false });

    assert.match(text, /est confirmée/);
    assert.doesNotMatch(text, /Confirmez-vous|Vous confirmez/);
  });

  it('shows the real currency of the store', () => {
    assert.match(buildOrderMessage(undefined, oneItemOrder), /12\s500 DA/);
    assert.match(buildOrderMessage(undefined, { ...oneItemOrder, currency: 'USD' }), /12\s500 USD/);
    assert.match(buildOrderMessage('Montant: {totalAmount} DA', { ...oneItemOrder, currency: 'USD' }), /12\s500 USD$/);
  });

  it("keeps the merchant's own template as written", () => {
    const text = buildOrderMessage('Salam {clientName}, commande {orderId}.', oneItemOrder);

    assert.equal(text, 'Salam Karim, commande 1001.');
  });
});
