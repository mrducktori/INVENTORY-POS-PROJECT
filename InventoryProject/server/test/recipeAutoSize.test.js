import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSizeSuggestions, sizeVolumeOz } from '../services/recipeAutoSizeService.js';

const sizes = [
  { name: '12oz', is_base: true },
  { name: '16oz' },
  { name: '22oz' }
];

test('sizeVolumeOz reads oz / ml and ignores word sizes', () => {
  assert.equal(sizeVolumeOz('16oz'), 16);
  assert.equal(Math.round(sizeVolumeOz('500 ml')), 17);
  assert.equal(sizeVolumeOz('Large'), null);
});

test('formula scales weight/volume units by cup volume and keeps count units the same', () => {
  const { items, source } = buildSizeSuggestions({
    sizes,
    lines: [
      { recipe_id: 'milk', unit: 'ml', base_qty: 120 },
      { recipe_id: 'lid', unit: 'pcs', base_qty: 1 }
    ]
  });
  assert.equal(source, 'formula');
  assert.deepEqual(items.find((i) => i.recipe_id === 'milk').suggested, { '16oz': 160, '22oz': 220 });
  assert.deepEqual(items.find((i) => i.recipe_id === 'lid').suggested, { '16oz': 1, '22oz': 1 });
});

test('AI numbers are used when sane; a smaller value for a bigger cup is raised', () => {
  const { items, source } = buildSizeSuggestions({
    sizes,
    lines: [{ recipe_id: 'tea', unit: 'g', base_qty: 10 }],
    ai: { tea: { '16oz': 14, '22oz': 12 } } // 22oz < 16oz: must be fixed
  });
  assert.equal(source, 'ai');
  assert.deepEqual(items[0].suggested, { '16oz': 14, '22oz': 14 });
});

test('wild or missing AI values fall back to the formula', () => {
  const { items, source } = buildSizeSuggestions({
    sizes,
    lines: [{ recipe_id: 'syrup', unit: 'ml', base_qty: 20 }],
    ai: { syrup: { '16oz': 9999 } } // > 5x base, and 22oz missing
  });
  assert.equal(source, 'formula');
  assert.equal(items[0].suggested['16oz'], 26.67);
  assert.equal(items[0].suggested['22oz'], 36.67);
});

test('a size smaller than the base never gets more than the base', () => {
  const { items } = buildSizeSuggestions({
    sizes: [{ name: '12oz' }, { name: '16oz', is_base: true }],
    lines: [{ recipe_id: 'milk', unit: 'ml', base_qty: 160 }],
    ai: { milk: { '12oz': 200 } }
  });
  assert.equal(items[0].suggested['12oz'], 160);
});
