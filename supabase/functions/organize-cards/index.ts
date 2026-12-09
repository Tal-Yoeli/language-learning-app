import {
  arrayOf,
  BadRequest,
  clean,
  CEFR,
  jsonResponse,
  objectSchema,
  oneOf,
  requireFields,
  serveAiFunction,
  STRING,
} from '../_shared/aiHandler.ts';

/**
 * Sorts a batch of the learner's existing flashcards into CEFR levels and
 * themes, so the app can regroup the library into level decks. It only
 * classifies: it never changes a card's text, and the app keeps every card
 * (and its review history) whatever comes back.
 */

const MAX_CARDS = 80;

const schema = objectSchema({
  cards: arrayOf(
    objectSchema({
      id: STRING,
      level: oneOf(CEFR),
      theme: STRING,
    }),
  ),
});

serveAiFunction(async (body, ai, request) => {
  const learningLanguage = clean(body.learningLanguage, 60);
  const nativeLanguage = clean(body.nativeLanguage, 60);
  requireFields({ learningLanguage, nativeLanguage });

  const cards = (Array.isArray(body.cards) ? body.cards : [])
    .map((item) => {
      const card = (item ?? {}) as Record<string, unknown>;
      return {
        id: clean(card.id, 80),
        term: clean(card.term, 120),
        translation: clean(card.translation, 120),
      };
    })
    .filter((card) => card.id && card.term);
  if (!cards.length) throw new BadRequest('No cards to organize.');
  if (cards.length > MAX_CARDS) throw new BadRequest(`At most ${MAX_CARDS} cards per request.`);

  // Theme catalogue comes from the app so the two never drift apart.
  const themes: Record<string, string[]> = {};
  const given = (body.themes ?? {}) as Record<string, unknown>;
  for (const level of CEFR) {
    themes[level] = (Array.isArray(given[level]) ? given[level] : [])
      .map((theme) => clean(theme, 40))
      .filter(Boolean)
      .slice(0, 15);
  }

  // Short ids keep the output small; mapped back below.
  const short = cards.map((card, index) => ({ ...card, key: `c${index + 1}` }));

  const result = await ai.structured<{ cards: Array<{ id: string; level: string; theme: string }> }>({
    name: 'organized_cards',
    schema,
    timeoutMs: 90_000,
    system: [
      `You sort ${learningLanguage} vocabulary flashcards (translations in ${nativeLanguage}) for a course organized by CEFR level.`,
      'For EVERY card return its id, the CEFR level at which a learner typically meets it, and a short theme in English.',
      'Level: judge by how common and basic the word is (A1 = the first few hundred everyday words; C1/C2 = rare, formal or idiomatic). Inflected or phrase cards take the level of their core word.',
      'Theme: use one of the suggested themes for that level whenever it fits reasonably, spelled exactly as given. Only if none fits, write a new 1-3 word theme in English (Title case, e.g. "Sport"). Keep related words in the same theme so they can form decks of up to 20 words.',
      'Do not invent, drop or merge cards: one entry per input id.',
    ].join('\n'),
    user: {
      suggestedThemes: themes,
      cards: short.map(({ key, term, translation }) => ({ id: key, term, translation })),
    },
  });

  const byKey = new Map(short.map((card) => [card.key, card.id]));
  const seen = new Set<string>();
  const organized = (result.cards ?? [])
    .map((item) => ({
      id: byKey.get(clean(item.id, 20)) ?? '',
      level: CEFR.includes(item.level) ? item.level : '',
      theme: clean(item.theme, 40),
    }))
    .filter((item) => item.id && item.level && !seen.has(item.id) && seen.add(item.id));

  return jsonResponse({ cards: organized }, 200, request);
});
