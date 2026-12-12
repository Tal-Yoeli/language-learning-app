import assert from 'node:assert/strict';
import test from 'node:test';

import { buildGlossIndex, lookupGloss } from '../src/tutor/gloss.ts';

const entry = (form: string, translation: string, lemma = form) => ({ form, lemma, translation, note: '' });
const index = buildGlossIndex([
  entry('Θα ήθελα', 'הייתי רוצה'),
  entry('νερό', 'מים'),
  entry('καλοκαίρι', 'קיץ'),
  entry('πήγαμε', 'הלכנו', 'πηγαίνω'),
  entry('το', 'את זה / ה-'),
]);
const meaning = (token: string) => lookupGloss(index, token);

test('exact forms match whatever the accents, case and punctuation', () => {
  assert.equal(meaning('Νερό,')?.entry.translation, 'מים');
  assert.equal(meaning('«το»')?.approximate, false);
});

test('a word inside a glossary expression finds the expression', () => {
  assert.equal(meaning('ήθελα')?.entry.form, 'Θα ήθελα');
});

test('the dictionary form finds its entry', () => {
  assert.equal(meaning('πηγαίνω')?.entry.form, 'πήγαμε');
});

test('another form of the same word is found, marked approximate', () => {
  const found = meaning('νερού');
  assert.equal(found?.entry.form, 'νερό');
  assert.equal(found?.approximate, true);
});

test('unrelated words that only start alike do not match', () => {
  assert.equal(meaning('καλά'), null);
  assert.equal(meaning('τον'), null, 'short words match exactly only');
  assert.equal(meaning('σπίτι'), null);
});
