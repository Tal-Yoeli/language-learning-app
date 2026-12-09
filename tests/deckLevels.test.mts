import assert from 'node:assert/strict';
import test from 'node:test';

import {
  captureLayout,
  decksByLevel,
  planReorganization,
  restoreLayout,
  suggestedThemes,
  summarizePlan,
  type CardAssignment,
} from '../src/lib/deckLevels.ts';

type Card = { id: string; term: string; known: number };
const card = (id: string, known = 0): Card => ({ id, term: id, known });
const range = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => card(`${prefix}${i}`));
let next = 0;
const makeId = () => `new-${(next += 1)}`;

test('levels are listed in order, with "not sorted" only when needed', () => {
  const groups = decksByLevel([
    { id: 'd1', name: 'Food', level: 'A1' as const, cards: range('f', 3) },
    { id: 'd2', name: 'Old deck', cards: range('o', 2) },
  ]);
  assert.deepEqual(groups.map((group) => group.level), ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unsorted']);
  assert.equal(groups[0].cardCount, 3);
  assert.equal(decksByLevel([{ id: 'd', name: 'x', level: 'B1' as const, cards: [] }]).length, 6);
});

test('suggested themes skip ones the level already has', () => {
  const themes = suggestedThemes('A1', [{ name: 'Food & drink', level: 'A1' }, { name: 'Clothing 2', level: 'A1' }]);
  assert.ok(!themes.includes('Food & drink'));
  assert.ok(!themes.includes('Clothing'));
  assert.ok(themes.includes('Professions'));
});

test('organizing keeps every card once, with its history, in decks of at most 20', () => {
  const food = range('food', 25);
  food[3] = card('food3', 7); // a card with history
  const decks = [
    { id: 'old-1', name: 'Greek words', cards: [...food, ...range('job', 6)] },
    { id: 'old-2', name: 'More', cards: [...range('rain', 5), card('job0'), ...range('odd', 2), card('lost')] },
  ];
  const assignments: CardAssignment[] = [
    ...food.map((c) => ({ id: c.id, level: 'A1' as const, theme: 'food & drink' })),
    ...range('job', 6).map((c) => ({ id: c.id, level: 'A1' as const, theme: 'Professions' })),
    ...range('rain', 5).map((c) => ({ id: c.id, level: 'A2' as const, theme: 'Weather & seasons' })),
    { id: 'odd0', level: 'A2', theme: 'Space' },
    { id: 'odd1', level: 'A2', theme: 'Sport' },
  ];
  const plan = planReorganization(decks, assignments, makeId);

  const ids = plan.flatMap((deck) => deck.cards.map((c) => c.id));
  assert.equal(ids.length, new Set(ids).size, 'no duplicates');
  assert.equal(ids.length, 25 + 6 + 5 + 2 + 1, 'nothing dropped');
  assert.ok(plan.every((deck) => deck.cards.length <= 20));
  assert.equal(plan.flatMap((d) => d.cards).find((c) => c.id === 'food3')?.known, 7);

  assert.deepEqual(
    plan.map((deck) => `${deck.level ?? '-'} ${deck.name} ${deck.cards.length}`),
    [
      'A1 Food & drink 1 20',
      'A1 Food & drink 2 5',
      'A1 Professions 6',
      'A2 Weather & seasons 5',
      'A2 More A2 words 2',
      '- More 1',
    ],
  );
  // Old ids go to the decks that took most of their cards; ids are unique.
  assert.equal(plan[0].id, 'old-1');
  assert.equal(plan[3].id, 'old-2');
  assert.equal(new Set(plan.map((d) => d.id)).size, plan.length);

  const summary = summarizePlan(plan);
  assert.deepEqual(summary.map((group) => group.level), ['A1', 'A2', 'unsorted']);
});

test('sorted words top up an existing deck of the same theme, then continue its numbering', () => {
  const decks = [
    { id: 'food', name: 'Food & drink', level: 'A1' as const, cards: range('old', 18) },
    { id: 'raw', name: 'Unsorted', cards: range('new', 5) },
  ];
  const plan = planReorganization(
    decks,
    range('new', 5).map((c) => ({ id: c.id, level: 'A1' as const, theme: 'Food & drink' })),
    makeId,
  );
  assert.deepEqual(
    plan.map((deck) => `${deck.id} ${deck.name} ${deck.cards.length}`),
    ['food Food & drink 20', 'raw Food & drink 2 3'],
  );
});

test('undo restores the old decks with the cards as they are now', () => {
  const decks = [
    { id: 'a', name: 'Mine', cards: [card('x'), card('y')] },
    { id: 'b', name: 'Other', cards: [card('z')] },
  ];
  const layout = captureLayout(decks);
  const plan = planReorganization(
    decks,
    [
      { id: 'x', level: 'A1', theme: 'Food & drink' },
      { id: 'y', level: 'A1', theme: 'Food & drink' },
      { id: 'z', level: 'A1', theme: 'Food & drink' },
    ],
    makeId,
  );
  // Reviewed after organizing, and a new card added.
  plan[0].cards = plan[0].cards.map((c) => (c.id === 'z' ? { ...c, known: 3 } : c));
  plan[0].cards.push(card('new'));

  const restored = restoreLayout(layout, plan);
  assert.deepEqual(restored.map((d) => [d.id, d.name, d.cards.map((c) => c.id)]), [
    ['a', 'Mine', ['x', 'y', 'new']],
    ['b', 'Other', ['z']],
  ]);
  assert.equal(restored[1].cards[0].known, 3);
});
