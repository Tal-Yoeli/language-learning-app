import { normalizeAnswer } from './learning.ts';

/**
 * Finds flashcards that hold several forms of one word — an adjective in its
 * masculine, feminine and neuter forms, for instance — and proposes one card
 * per form, so each form is practised on its own.
 *
 * Recognised shapes of the term:
 *   καλός/καλή/καλό · ο καλός, η καλή, το καλό · καλός, -ή, -ό
 *   όμορφος -η -ο · καλός (-ή, -ό) · كبير/كبيرة · bueno, -a
 * A card is only split when every part is a form of the same word (the parts
 * share a stem); a phrase such as "γεια σου, τι κάνεις" is left alone.
 */

export type SplittableCard = {
  id: string;
  term: string;
  translation: string;
  example: string;
  exampleTranslation: string;
};

export type CardForm = {
  term: string;
  translation: string;
  example: string;
  exampleTranslation: string;
};

export type SplitProposal = { cardId: string; original: string; forms: CardForm[] };

/** Articles that may precede a form; kept on the form, ignored for the stem. */
const ARTICLES = new Set([
  'ο', 'η', 'το', 'οι', 'τα', 'ένας', 'μια', 'μία', 'ένα',
  'el', 'la', 'los', 'las', 'le', 'les', 'il', 'lo', 'der', 'die', 'das', 'o', 'a', 'os', 'as',
]);

/** Greek masculine adjective endings, whose removal gives the stem for -ή, -ό… */
const GREEK_ENDINGS = ['ός', 'ος', 'ής', 'ης', 'ύς', 'υς', 'άς', 'ας'];

const SEPARATORS = /\s*[\/|,;·]\s*|\s+(?=[-–]\S)/u;

function splitParts(text: string) {
  return text
    .replace(/[()]/g, ',')
    .split(SEPARATORS)
    .map((part) => part.trim())
    .filter(Boolean);
}

function withoutArticle(part: string) {
  const words = part.split(/\s+/);
  return words.length > 1 && ARTICLES.has(normalizeAnswer(words[0]))
    ? words.slice(1).join(' ')
    : part;
}

function expandSuffix(base: string, suffix: string) {
  const ending = GREEK_ENDINGS.find((item) => base.endsWith(item));
  if (ending) return base.slice(0, base.length - ending.length) + suffix;
  return base.slice(0, Math.max(1, base.length - suffix.length)) + suffix;
}

function commonPrefixLength(words: string[]) {
  const [first, ...rest] = words;
  let length = 0;
  while (
    length < first.length &&
    rest.every((word) => word[length] === first[length])
  ) {
    length += 1;
  }
  return length;
}

/** The separate forms in a term, or null when it is a single word or a phrase. */
export function termForms(term: string): string[] | null {
  const parts = splitParts(term);
  if (parts.length < 2 || parts.length > 4) return null;

  const base = parts[0];
  if (/^[-–]/.test(base)) return null;
  const forms = parts.map((part) =>
    /^[-–]/.test(part) ? expandSuffix(withoutArticle(base), part.replace(/^[-–]\s*/, '')) : part,
  );

  // Every form must be one word (plus an optional article)…
  const words = forms.map((form) => withoutArticle(form));
  if (words.some((word) => /\s/.test(word))) return null;
  // …and they must share a stem: forms of one word, not a list of words.
  const normalized = words.map(normalizeAnswer);
  if (new Set(normalized).size !== normalized.length) return null;
  // Forms differ only in their ending (καλός/καλή/καλό); two words that merely
  // start alike (καλημέρα/καληνύχτα) do not qualify.
  const shortest = Math.min(...normalized.map((word) => word.length));
  if (commonPrefixLength(normalized) < Math.max(3, shortest - 3)) return null;

  return forms;
}

function exampleUses(example: string, form: string) {
  const word = normalizeAnswer(withoutArticle(form));
  return ` ${normalizeAnswer(example)} `.includes(` ${word} `);
}

/**
 * One card per form. Translations are matched form by form when the card
 * lists the same number of them ("טוב/טובה/טוב"); otherwise each form keeps the
 * whole translation plus a short label (e.g. masculine/feminine/neuter in the
 * learner's language) so the cards can be told apart in both directions.
 */
export function splitCard(
  card: SplittableCard,
  labels: (count: number) => string[],
): CardForm[] | null {
  const forms = termForms(card.term);
  if (!forms) return null;

  const translations = splitParts(card.translation);
  const formLabels = labels(forms.length);
  // Matched one-to-one when the card lists one translation per form. If two
  // forms would then share a translation (גדול for μεγάλος and μεγάλο), each
  // also gets its label so the cards can be told apart in reverse review.
  const matched = translations.length === forms.length;
  const distinct = new Set(translations.map(normalizeAnswer)).size === translations.length;
  const labelled = (text: string, index: number) =>
    formLabels[index] ? `${text} (${formLabels[index]})` : text;

  return forms.map((term, index) => {
    const ownExample = exampleUses(card.example, term);
    return {
      term,
      translation: matched
        ? distinct
          ? translations[index]
          : labelled(translations[index], index)
        : labelled(card.translation, index),
      example: ownExample ? card.example : '',
      exampleTranslation: ownExample ? card.exampleTranslation : '',
    };
  });
}

export function proposeSplits(
  cards: SplittableCard[],
  labels: (count: number) => string[],
): SplitProposal[] {
  return cards.flatMap((card) => {
    const forms = splitCard(card, labels);
    return forms ? [{ cardId: card.id, original: card.term, forms }] : [];
  });
}

/** Gender labels in the learner's own language, for 2- and 3-form words. */
export function genderLabels(motherTongue: string) {
  const hebrew = /hebrew|עברית/i.test(motherTongue);
  return (count: number) => {
    if (count === 2) return hebrew ? ['זכר', 'נקבה'] : ['masc.', 'fem.'];
    if (count === 3) return hebrew ? ['זכר', 'נקבה', 'סתמי'] : ['masc.', 'fem.', 'neut.'];
    return [];
  };
}
