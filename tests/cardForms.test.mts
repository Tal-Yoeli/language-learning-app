import assert from 'node:assert/strict';
import test from 'node:test';

import { genderLabels, proposeSplits, splitCard, termForms } from '../src/lib/cardForms.ts';

const hebrewLabels = genderLabels('Hebrew');
const card = (term: string, translation = 'טוב', example = '', exampleTranslation = '') => ({
  id: 'c1',
  term,
  translation,
  example,
  exampleTranslation,
});

test('full forms separated by slashes or commas are split', () => {
  assert.deepEqual(termForms('καλός/καλή/καλό'), ['καλός', 'καλή', 'καλό']);
  assert.deepEqual(termForms('ο καλός, η καλή, το καλό'), ['ο καλός', 'η καλή', 'το καλό']);
  assert.deepEqual(termForms('كبير/كبيرة'), ['كبير', 'كبيرة']);
});

test('ending shorthand is expanded from the stem', () => {
  assert.deepEqual(termForms('καλός, -ή, -ό'), ['καλός', 'καλή', 'καλό']);
  assert.deepEqual(termForms('όμορφος -η -ο'), ['όμορφος', 'όμορφη', 'όμορφο']);
  assert.deepEqual(termForms('καλός (-ή, -ό)'), ['καλός', 'καλή', 'καλό']);
  assert.deepEqual(termForms('γλυκός, -ιά, -ό'), ['γλυκός', 'γλυκιά', 'γλυκό']);
  assert.deepEqual(termForms('bueno, -a'), ['bueno', 'buena']);
});

test('phrases, single words and different words that start alike are left alone', () => {
  assert.equal(termForms('γεια σου, τι κάνεις'), null);
  assert.equal(termForms('νερό'), null);
  assert.equal(termForms('καλημέρα, καληνύχτα'), null);
  assert.equal(termForms('σπίτι / σχολείο'), null);
  assert.equal(termForms('well-known'), null);
});

test('translations are matched form by form when they line up and differ', () => {
  const forms = splitCard(card('καλός/καλή', 'טוב/טובה'), hebrewLabels)!;
  assert.deepEqual(forms.map((form) => form.translation), ['טוב', 'טובה']);
});

test('forms that would share a translation get gender labels instead', () => {
  const forms = splitCard(card('μεγάλος/μεγάλη/μεγάλο', 'גדול/גדולה/גדול'), hebrewLabels)!;
  assert.deepEqual(forms.map((form) => form.translation), ['גדול (זכר)', 'גדולה (נקבה)', 'גדול (סתמי)']);
});

test('otherwise each form keeps the translation with a gender label', () => {
  const forms = splitCard(card('καλός, -ή, -ό', 'טוב'), hebrewLabels)!;
  assert.deepEqual(forms.map((form) => form.translation), ['טוב (זכר)', 'טוב (נקבה)', 'טוב (סתמי)']);
  const english = splitCard(card('bueno, -a', 'good'), genderLabels('English'))!;
  assert.deepEqual(english.map((form) => form.translation), ['good (masc.)', 'good (fem.)']);
});

test('the example stays only on the form it uses', () => {
  const forms = splitCard(
    card('καλός/καλή/καλό', 'טוב', 'Η μέρα είναι καλή.', 'היום טוב.'),
    hebrewLabels,
  )!;
  assert.deepEqual(forms.map((form) => form.example), ['', 'Η μέρα είναι καλή.', '']);
  assert.equal(forms[1].exampleTranslation, 'היום טוב.');
});

test('proposals list only the cards that can be split', () => {
  const proposals = proposeSplits(
    [card('νερό'), { ...card('καλός/καλή/καλό'), id: 'c2' }, { ...card('γεια σου, τι κάνεις'), id: 'c3' }],
    hebrewLabels,
  );
  assert.deepEqual(proposals.map((proposal) => proposal.cardId), ['c2']);
  assert.equal(proposals[0].forms.length, 3);
});
