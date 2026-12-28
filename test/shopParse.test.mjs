import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	cleanColor,
	diametersIn,
	filamentsOf,
	materialOf,
	plainText,
	productFromTitle,
	temperaturesIn,
	tidyColor,
	titleCase,
	weightsIn
} from '../scripts/lib/shopParse.mjs';

/** A ShopProduct as shops.mjs makes them. */
const product = (title, options = [], variants = [[]], change = {}) => ({
	id: change.id ?? title,
	handle: title.toLowerCase().replace(/\W+/g, '-'),
	title,
	type: change.type ?? '',
	url: `https://shop.test/products/${title.toLowerCase().replace(/\W+/g, '-')}`,
	body: change.body ?? '',
	options,
	variants: variants.map((values, i) => ({ id: `${title}-${i}`, sku: '', values }))
});

test('materials: the first that matches, with + and the filled kinds', () => {
	assert.equal(materialOf('Rapid PLA Plus'), 'PLA+');
	assert.equal(materialOf('PLA PRO+'), 'PLA+');
	assert.equal(materialOf('PLA Pro'), 'PLA');
	assert.equal(materialOf('HTPLA'), 'PLA');
	assert.equal(materialOf('rePETG Loopfill'), 'PETG');
	assert.equal(materialOf('High Strength Carbon Fiber HTPETG'), 'PETG-CF');
	assert.equal(materialOf('Pro PCTG-GF10'), 'PCTG-GF');
	assert.equal(materialOf('PC-ABS'), 'PC');
	assert.equal(materialOf('AMIDEX NYLON 12'), 'PA');
	assert.equal(materialOf('PAHT-CF (PPA-CF)'), 'PPA-CF');
	assert.equal(materialOf('PEBA 90A Flexible'), 'PEBA');
	assert.equal(materialOf('TPU 95A'), 'TPU');
	assert.equal(materialOf('Filament Dryer'), null);
});

test('sizes: diameters and weights as the shop writes them', () => {
	assert.deepEqual(diametersIn('1.75mm ±0.03 mm'), [1.75]);
	assert.deepEqual(diametersIn('Diameter: 1.75±0.02mm'), [1.75]);
	assert.deepEqual(diametersIn('1,75 mm and 2.85mm'), [1.75, 2.85]);
	assert.deepEqual(diametersIn('0.03mm tolerance'), []);
	assert.deepEqual(diametersIn('3mm wall, 1.75 mm filament', true), [1.75]);
	assert.deepEqual(diametersIn('3 mm'), [3]);
	assert.deepEqual(weightsIn('1KG/2.2LB'), [1000]);
	assert.deepEqual(weightsIn('1kg Spool(2.2 lbs)'), [1000]);
	assert.deepEqual(weightsIn('5lb'), [2268]);
	assert.deepEqual(weightsIn('0,85 kg'), [850]);
	assert.deepEqual(weightsIn('750g'), [750]);
	assert.deepEqual(weightsIn('25kg pellets'), []);
	assert.deepEqual(weightsIn('1kg / 3kg'), [1000, 3000]);
});

test('temperatures only where the description gives a range in °C', () => {
	assert.deepEqual(temperaturesIn('Printing Temperature: 190-220°C\nBed Temperature: 50 - 60 °C'), {
		nozzle: [190, 220],
		bed: [50, 60]
	});
	assert.deepEqual(temperaturesIn('Nozzle temp 230℃~250℃'), { nozzle: [230, 250] });
	assert.deepEqual(temperaturesIn('Print at 200 degrees'), {});
	assert.deepEqual(temperaturesIn('Nozzle: 250-190°C'), {});
	assert.deepEqual(temperaturesIn('Heated bed: 0-160°C'), {});
});

test('descriptions lose their markup', () => {
	assert.equal(
		plainText('<p>Nozzle&nbsp;temp:<br>200&deg;C</p><script>x()</script>'),
		'Nozzle temp:\n200°C'
	);
});

test('colors lose hex codes, weights and a leading material', () => {
	assert.equal(cleanColor('Translucent Pink (#FFA3B5)'), 'Translucent Pink');
	assert.equal(cleanColor('Black HEX Code #000000'), 'Black');
	assert.equal(cleanColor('Black - 95A'), 'Black');
	assert.equal(tidyColor('PLA+ Midnight', 'PLA+'), 'Midnight');
	assert.equal(tidyColor('PLA', 'PLA'), 'PLA');
	assert.equal(tidyColor('High speed black-1KG', 'TPU'), 'High speed black');
	assert.equal(tidyColor('3.5KG Perfect Yellow', 'PLA'), 'Perfect Yellow');
	assert.equal(tidyColor('2.85mm Crystal Clear', 'PETG'), 'Crystal Clear');
	assert.equal(titleCase('COOL GRAY'), 'Cool Gray');
	assert.equal(titleCase('MATTE PLA PRO+'), 'Matte PLA Pro+');
});

test('product names: before the first separator, without brand, sizes and filler', () => {
	assert.equal(
		productFromTitle('Overture Matte PLA 3D Printer Filament 1.75mm - 4 Pack', 'Overture'),
		'Matte PLA'
	);
	assert.equal(productFromTitle('Polymaker™ HT-PLA Pro', 'Polymaker'), 'HT-PLA Pro');
	assert.equal(productFromTitle('PLA+ HS (Pro)', 'Voxel PLA'), 'PLA+ HS');
});

test('one group per product line and color, with every size it is sold in', () => {
	const { groups, skipped } = filamentsOf({ brand: 'Overture' }, [
		product(
			'Overture High Speed TPU 95A 3D Printer Filament 1.75mm',
			['Color', 'Size', 'Weight'],
			[
				['Black', '1.75mm', '1 kg'],
				['Black', '1.75mm', '2 kg'],
				['White', '1.75mm', '1 kg']
			],
			{ body: '<p>Printing temperature: 210-230°C</p>' }
		)
	]);
	assert.deepEqual(skipped, []);
	assert.equal(groups.length, 2);
	const black = groups.find((g) => g.color === 'Black');
	assert.equal(black.material, 'TPU');
	assert.equal(black.product, 'High Speed TPU 95A');
	assert.deepEqual(black.sizes, [
		{ weight_g: 1000, diameter_mm: 1.75 },
		{ weight_g: 2000, diameter_mm: 1.75 }
	]);
	assert.deepEqual(black.nozzle, [210, 230]);
	assert.equal(black.from.nozzle_temp_c, 'description');
	assert.equal(black.from.weight_g, 'option');
	assert.equal(black.hex, undefined);
});

test('a title pattern gives the color and product; shipping options and sample coils are ignored', () => {
	const rules = {
		brand: 'Hatchbox',
		colorOption: '(?!)',
		titleCase: true,
		title: '^(?<color>.+?)\\s+(?<product>(?:MATTE\\s+)?PLA\\b.*?)\\s+FILAMENT\\b'
	};
	const { groups } = filamentsOf(rules, [
		product('ORANGE MATTE PLA FILAMENT - 1.75MM, 1KG SPOOL', ['Ship from'], [['US'], ['EU']]),
		product(
			'COOL GRAY PLA FILAMENT - 1.75MM, 1KG SPOOL',
			['Size'],
			[['1kg Spool'], ['Sample Coil']]
		)
	]);
	assert.deepEqual(
		groups.map((g) => [g.product, g.color, g.sizes.length]),
		[
			['Matte PLA', 'Orange', 1],
			['PLA', 'Cool Gray', 1]
		]
	);
	assert.equal(groups[0].from.color, 'title');
});

test('several title patterns are tried in order; a title none matches is skipped', () => {
	const rules = {
		brand: 'Protopasta',
		colorOption: '(?!)',
		title: ['^(?<product>.+?\\bPLA)\\s+-\\s+(?<color>.+)$', '^(?<color>.+?)\\s+(?<product>HTPLA)$']
	};
	const { groups, skipped } = filamentsOf(rules, [
		product('Premium Basic PLA - Yellow', ['Diameter', 'Size'], [['1.75mm', '1kg Spool']], {
			type: '3D Printer Filament'
		}),
		product('Orange Quantum Dot HTPLA', ['Diameter', 'Size'], [['1.75mm', '500g Spool']], {
			type: '3D Printer Filament'
		}),
		product('Clear Flexible TPU', ['Diameter', 'Size'], [['1.75mm', '500g Spool']], {
			type: '3D Printer Filament'
		})
	]);
	assert.deepEqual(
		groups.map((g) => [g.product, g.color]),
		[
			['Premium Basic PLA', 'Yellow'],
			['HTPLA', 'Orange Quantum Dot']
		]
	);
	assert.equal(skipped.length, 1);
	assert.match(skipped[0].reason, /title pattern/);
});

test('hex: from the color option, or from the description when the shop states it there', () => {
	const fromOption = filamentsOf({ brand: 'QIDI Tech', diameter: 1.75 }, [
		product('PETG Rapido Filament', ['Weight', 'Color'], [['1 Kg', 'White HEX Code #ffffff']])
	]);
	assert.equal(fromOption.groups[0].hex, '#FFFFFF');
	assert.equal(fromOption.groups[0].color, 'White');
	assert.equal(fromOption.groups[0].from.color_hex, 'option');
	assert.equal(fromOption.groups[0].from.diameter_mm, 'shop');

	const fromBody = filamentsOf(
		{
			brand: 'Atomic Filament',
			colorOption: '(?!)',
			title: '^(?<color>.+?)\\s+(?<product>PLA\\b.*?)\\s+Filament\\b',
			hexInBody: 'HEX COLOR:\\s*#([0-9A-F]{6})'
		},
		[
			product('Galactic Teal PLA Filament', ['Size'], [['1.75mm - 1KG']], {
				body: '<p>HEX COLOR: #3d4b4b.</p>'
			})
		]
	);
	assert.equal(fromBody.groups[0].hex, '#3D4B4B');
	assert.equal(fromBody.groups[0].from.color_hex, 'description');
});

test('the Atomic Filament rule reads both ways its pages state a hex', () => {
	const shops = JSON.parse(readFileSync(new URL('../watch/shops.json', import.meta.url), 'utf8'));
	const atomic = shops.find((s) => s.brand === 'Atomic Filament');
	const bodies = {
		'<p>HEX COLOR: #3d4b4b.</p>': '#3D4B4B',
		'<p>Indicative color reference: #142A71, attributed to Filamentcolors.xyz.</p>': '#142A71'
	};
	for (const [body, hex] of Object.entries(bodies)) {
		const { groups } = filamentsOf(atomic, [
			product('Navy Opaque PCTG PRO Filament AMS Compatible', ['Size'], [['1.75mm - 1KG']], {
				body
			})
		]);
		assert.equal(groups[0]?.hex, hex, body);
	}
});

test('a filament without a stated diameter, weight or color is skipped, never guessed', () => {
	const { groups, skipped } = filamentsOf({ brand: 'ELEGOO' }, [
		product('PA6-CF Filament', ['Color'], [['Black']]),
		product('PLA Matte Filament', ['Color', 'Size'], [['Black', '1.75mm']]),
		product('PETG Filament 1kg 1.75mm', ['Title'], [['Default Title']])
	]);
	assert.deepEqual(groups, []);
	assert.deepEqual(
		skipped.map((s) => s.reason),
		['no diameter for Black', 'no weight for Black', 'no color']
	);
});

test('bundles, packs, samples and non-filament products are left out without a reason', () => {
	const { groups, skipped } = filamentsOf({ brand: 'X' }, [
		product('PLA Filament 1.75mm 1kg - 4 Pack', ['Color'], [['Black']]),
		product('PLA Mystery Box Filament', ['Color'], [['Mixed']]),
		product('50g Sample Coil PLA Filament', ['Color'], [['Red']]),
		product('Filament Dryer D1', ['Title'], [['Default Title']]),
		product('Sticker sheet', ['Title'], [['Default Title']])
	]);
	assert.deepEqual(groups, []);
	assert.deepEqual(
		skipped.map((s) => s.reason),
		['no material in the name']
	);
});

test('review: PET-G is PETG, not PET', () => {
	assert.equal(materialOf('PET-G Filament'), 'PETG');
	assert.equal(materialOf('PET Filament'), 'PET');
});

test('review: a weight only in pounds is snapped to the metric weight it stands for', () => {
	assert.deepEqual(weightsIn('2.2 lbs'), [1000]);
	assert.deepEqual(weightsIn('5lb'), [2268]);
	assert.deepEqual(weightsIn('11 lbs'), [5000]);
});

test('review: a description hex is used only for a product with one color', () => {
	const rules = { brand: 'Atomic Filament', hexInBody: 'HEX COLOR:\\s*#([0-9A-F]{6})' };
	const { groups } = filamentsOf(rules, [
		product('PLA Filament 1.75mm 1kg', ['Color'], [['Red'], ['Blue']], {
			body: '<p>HEX COLOR: #3D4B4B</p>'
		})
	]);
	assert.deepEqual(
		groups.map((g) => g.hex),
		[undefined, undefined]
	);
});
