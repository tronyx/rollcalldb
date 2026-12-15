import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	keyMaterial,
	matchKey,
	materialCode,
	ofdKeys,
	productLine,
	productName,
	spoolmandbKeys
} from '../scripts/lib/keys.mjs';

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
		assert.equal(matchKey(c.brand, keyMaterial(c.material, c.product), c.color), c.keys[0]);
	});
}

const spoolmandbCases = JSON.parse(
	readFileSync(new URL('./fixtures/spoolmandb-keys.json', import.meta.url), 'utf8')
);

for (const [i, c] of spoolmandbCases.entries()) {
	test(`spoolmandbKeys case ${i}: ${c.brand} | ${c.material} | ${c.written} | ${c.name}`, () => {
		assert.deepEqual(spoolmandbKeys(c.brand, c.material, c.written, c.name), c.keys);
	});
}

test('a Plus in front of a SpoolmanDB color can be the material', () => {
	const azure = spoolmandbKeys('AzureFilm', 'ABS', 'ABS', 'Plus BLACK');
	assert.ok(azure.includes(ofdKeys('AzureFilm', 'ABS', 'ABS Plus', 'Black')[0]));
	const tecbears = spoolmandbKeys('TECBEARS', 'PLA', 'PLA', 'Plus High Speed Grey');
	assert.ok(tecbears.includes(ofdKeys('TECBEARS', 'PLA', 'Plus High Speed PLA', 'Grey')[1]));
});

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

// The same cases as Rollcall's findMatch tests (frontend/src/lib/util/shareFilament.test.ts).
test('a product line drops the brand and material words', () => {
	assert.equal(productLine('PLA Matte', 'Sunlu', 'PLA'), 'matte');
	assert.equal(productLine('Sunlu PLA Matte', 'Sunlu', 'PLA'), 'matte');
	assert.equal(productLine('PLA Silk', 'SUNLU', 'pla'), 'silk');
	assert.equal(productLine('PLA Glow', 'Sunlu', 'PLA'), 'glow');
	assert.equal(productLine('PLA Basic', 'Sunlu', 'PLA'), 'basic');
	assert.equal(productLine('PolyLite PETG', 'Polymaker', 'PETG'), 'polylite');
	assert.equal(productLine('Prusament PLA Blend', 'Prusament', 'PLA'), 'blend');
	assert.equal(productLine('Bambu PLA Silk+', 'Bambu Lab', 'PLA'), 'silk+');
});

test('a PLA+ product line drops the PLA+ too, however it is written', () => {
	assert.equal(productLine('PLA Plus', 'ELEGOO', 'PLA'), '');
	assert.equal(productLine('PLA +', 'ELEGOO', 'PLA'), '');
	assert.equal(productLine('Silk PLA+', 'SUNLU', 'PLA'), 'silk');
	assert.equal(productLine('PLA+ Pro', 'eSUN', 'PLA+'), 'pro');
});

test('the material keys see: a PLA named PLA+ or PLA Plus is a PLA+', () => {
	assert.equal(keyMaterial('PLA', 'Standard PLA+'), 'PLA+');
	assert.equal(keyMaterial('PLA', 'RAPID PLA Plus'), 'PLA+');
	assert.equal(keyMaterial('ABS', 'ABS +'), 'ABS+');
	assert.equal(keyMaterial('PLA', 'PLA-Silk'), 'PLA');
	assert.equal(keyMaterial('PLA', 'PLA Silk+'), 'PLA');
	assert.equal(keyMaterial('PLA+', 'PLA'), 'PLA+');
	assert.equal(keyMaterial('PLA', ''), 'PLA');
	assert.equal(keyMaterial('', 'PLA+'), '');
});

test('PLA and PLA+ have different keys; Plus is +', () => {
	assert.notEqual(matchKey('eSUN', 'PLA', 'Blue'), matchKey('eSUN', 'PLA+', 'Blue'));
	assert.equal(matchKey('eSUN', 'PLA Plus', 'Blue'), matchKey('eSUN', 'PLA+', 'Blue'));
	assert.equal(matchKey('Surplus', 'PLA', 'Plum'), 'surplus|pla|plum');
});

test('only the material, or no product name, is no line', () => {
	assert.equal(productLine('PLA', 'Sunlu', 'PLA'), '');
	assert.equal(productLine('', 'Sunlu', 'PLA'), '');
	assert.equal(productLine(null, 'Sunlu', 'PLA'), '');
	assert.equal(productLine(undefined, 'Sunlu', 'PLA'), '');
	assert.equal(productLine('Sunlu', 'Sunlu', 'PLA'), '');
});
