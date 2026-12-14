import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchKey, materialCode, ofdKeys, productName } from '../scripts/lib/keys.mjs';

const cases = JSON.parse(
	readFileSync(new URL('./fixtures/match-keys.json', import.meta.url), 'utf8')
);

test('the shared match-keys fixture has enough cases', () => {
	assert.ok(cases.length >= 20);
});

for (const [i, c] of cases.entries()) {
	test(`ofdKeys case ${i}: ${c.brand} | ${c.material} | ${c.product} | ${c.color}`, () => {
		const keys = ofdKeys(c.brand, c.material, c.product, c.color);
		assert.deepEqual(keys, c.keys);
		assert.equal(matchKey(c.brand, c.material, c.color), c.keys[0]);
	});
}

test('eSUN and Esun match', () => {
	assert.equal(matchKey('eSUN', 'PLA', 'Black'), matchKey('Esun', 'PLA', 'Black'));
});

test('a product line matches without the material word', () => {
	assert.deepEqual(ofdKeys('Polymaker', 'PETG', 'PolyLite PETG', 'Blue'), [
		'polymaker|petg|blue',
		'polymaker|petg|polyliteblue'
	]);
});

test('product names drop the brand like Rollcall', () => {
	assert.equal(productName('Prusament', 'Prusament PLA Blend'), 'PLA Blend');
	assert.equal(productName('Prusament', 'prusament-pla'), 'pla');
	assert.equal(productName('Prusament', 'Prusament'), 'Prusament');
	assert.equal(productName('Prusament', 'PETG'), 'PETG');
	// A brand that ends inside a character is not a prefix.
	assert.equal(productName('É', 'Éa'), 'a');
	assert.equal(productName('Ã', 'Éa'), 'Éa');
});

test('SpoolmanDB material names become Rollcall codes', () => {
	assert.equal(materialCode('Flexible (TPU)'), 'TPU');
	assert.equal(materialCode('Polycarbonate (PC)'), 'PC');
	assert.equal(materialCode('PLA+'), 'PLA+');
	assert.equal(materialCode('PEKK'), 'PEKK');
	assert.equal(materialCode(' pla '), 'PLA');
});
