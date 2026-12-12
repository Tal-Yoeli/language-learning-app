import { normalizeAnswer } from '../lib/learning.ts';
import type { GlossEntry } from './types.ts';

/**
 * Finds the meaning of a word the learner taps in a reading text or story.
 *
 * The lesson glossary lists words as they appear in the text, but generators
 * miss some, list expressions of several words, or give a word in another
 * form than the one tapped. So the lookup tries, in order:
 *  1. the exact form (accents, case and punctuation ignored);
 *  2. a word that is part of a glossary expression ("θα ήθελα" → "ήθελα");
 *  3. the dictionary form (lemma) of an entry;
 *  4. a form of the same word: the longest shared stem with a known form or
 *     lemma (νερού → νερό), marked `approximate` so the UI can say so.
 */

export type GlossMatch = { entry: GlossEntry; approximate: boolean };

export type GlossIndex = {
  exact: Map<string, GlossEntry>;
  stems: Array<{ key: string; entry: GlossEntry }>;
};

export function stripToken(token: string) {
  return token.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
}

export function buildGlossIndex(entries: GlossEntry[]): GlossIndex {
  const exact = new Map<string, GlossEntry>();
  const stems: GlossIndex['stems'] = [];
  const put = (key: string, entry: GlossEntry) => {
    if (key && !exact.has(key)) exact.set(key, entry);
  };

  // Whole forms first so they win over parts of expressions and lemmas.
  for (const entry of entries) put(normalizeAnswer(entry.form), entry);
  for (const entry of entries) {
    const words = normalizeAnswer(entry.form).split(' ').filter(Boolean);
    if (words.length > 1) for (const word of words) if (word.length > 2) put(word, entry);
  }
  for (const entry of entries) put(normalizeAnswer(entry.lemma), entry);

  for (const entry of entries) {
    for (const source of [entry.form, entry.lemma]) {
      const key = normalizeAnswer(source);
      if (key && !key.includes(' ')) stems.push({ key, entry });
    }
  }
  return { exact, stems };
}

function sharedPrefix(a: string, b: string) {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length += 1;
  return length;
}

export function lookupGloss(index: GlossIndex, token: string): GlossMatch | null {
  const key = normalizeAnswer(stripToken(token));
  if (!key) return null;
  const found = index.exact.get(key);
  if (found) return { entry: found, approximate: false };

  // Short words (articles, pronouns) only match exactly: their "stems" say
  // nothing about meaning.
  if (key.length < 4) return null;
  let best: { entry: GlossEntry; length: number } | null = null;
  for (const { key: candidate, entry } of index.stems) {
    if (candidate.length < 3) continue;
    const length = sharedPrefix(key, candidate);
    // Only the endings may differ, and only by a few letters: νερ|ού ~ νερ|ό,
    // but not καλ|ά ~ καλ|οκαίρι.
    const endingsShort = key.length - length <= 3 && candidate.length - length <= 3;
    if (length >= 3 && endingsShort && (!best || length > best.length)) {
      best = { entry, length };
    }
  }
  return best ? { entry: best.entry, approximate: true } : null;
}
