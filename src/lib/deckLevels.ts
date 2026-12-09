/**
 * Decks grouped by CEFR level (A1 … C2). A deck carries an optional `level`;
 * decks made before levels existed have none and show as "Not sorted" until
 * the learner organizes them. Cards never change identity here: reorganizing
 * moves the same card objects (with all their review history) into new decks.
 */

export const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];
export type LevelKey = CefrLevel | 'unsorted';

/** Words in a new deck; learners can add more afterwards. */
export const DECK_SIZE = 20;
/** Smaller theme groups are merged into one "More … words" deck per level. */
const MIN_THEME_SIZE = 3;

export const LEVEL_NAMES: Record<CefrLevel, string> = {
  A1: 'Beginner',
  A2: 'Elementary',
  B1: 'Intermediate',
  B2: 'Upper intermediate',
  C1: 'Advanced',
  C2: 'Proficient',
};

/**
 * Suggested deck themes per level, roughly in the order a course meets them.
 * Also given to the AI that sorts existing cards, so decks get familiar names.
 */
export const LEVEL_THEMES: Record<CefrLevel, string[]> = {
  A1: [
    'Greetings & basics',
    'Numbers & time',
    'Family & people',
    'Food & drink',
    'Professions',
    'Places in town',
    'Clothing',
    'Home & furniture',
    'Colours & descriptions',
    'Daily routine',
  ],
  A2: [
    'Weather & seasons',
    'Feelings',
    'Travel & transport',
    'Shopping',
    'Health & body',
    'Hobbies & free time',
    'Work & school',
    'Nature & animals',
  ],
  B1: [
    'Opinions & discussion',
    'Media & news',
    'Environment',
    'Relationships',
    'Culture & traditions',
    'Money & services',
    'Plans & the future',
  ],
  B2: [
    'Society',
    'Science & technology',
    'Working life',
    'Arts & literature',
    'Abstract ideas',
  ],
  C1: ['Idioms & expressions', 'Formal & academic language', 'Nuance & register'],
  C2: ['Rare idioms', 'Specialist vocabulary', 'Literary language'],
};

export function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === 'string' && (CEFR_LEVELS as readonly string[]).includes(value);
}

export function levelOf(deck: { level?: unknown }): LevelKey {
  return isCefrLevel(deck.level) ? deck.level : 'unsorted';
}

type DeckLike<C> = { id: string; name: string; level?: CefrLevel; cards: C[] };

export type LevelGroup<D> = { level: LevelKey; decks: D[]; cardCount: number };

/** Every CEFR level (empty ones too), then "Not sorted" if any deck lacks one. */
export function decksByLevel<C, D extends DeckLike<C>>(decks: D[]): LevelGroup<D>[] {
  const keys: LevelKey[] = [...CEFR_LEVELS];
  if (decks.some((deck) => levelOf(deck) === 'unsorted')) keys.push('unsorted');
  return keys.map((level) => {
    const inLevel = decks.filter((deck) => levelOf(deck) === level);
    return {
      level,
      decks: inLevel,
      cardCount: inLevel.reduce((sum, deck) => sum + deck.cards.length, 0),
    };
  });
}

function themeKey(name: string) {
  return name.trim().toLocaleLowerCase().replace(/\s+\d+$/, '');
}

/** Suggested themes the level does not have a deck for yet. */
export function suggestedThemes(level: CefrLevel, decks: Array<{ name: string; level?: CefrLevel }>) {
  const taken = new Set(
    decks.filter((deck) => deck.level === level).map((deck) => themeKey(deck.name)),
  );
  return LEVEL_THEMES[level].filter((theme) => !taken.has(themeKey(theme)));
}

export type CardAssignment = { id: string; level: CefrLevel; theme: string };

export type PlannedDeck<C> = { id: string; name: string; level?: CefrLevel; cards: C[] };

/**
 * Regroups a language's library into level decks of at most DECK_SIZE cards.
 * Only cards of decks without a level are moved; decks that already have a
 * level keep their id, name and cards (and may receive more, see below).
 *
 * - Cards keep their order and their objects (review history included); each
 *   card appears exactly once even if two decks held the same id.
 * - Sorted cards first top up an existing deck of the same level and theme
 *   (up to DECK_SIZE), so there are no two "Food & drink" decks in A1.
 * - A theme with more than DECK_SIZE cards is split ("Food & drink 2", …).
 * - Themes with fewer than MIN_THEME_SIZE cards in a level are merged into
 *   "More A1 words" so the library does not fill up with one-card decks.
 * - Cards the AI did not sort stay together, unsorted, under their old deck
 *   name, so nothing is ever dropped.
 * - Each old deck id is reused by the new deck that received most of its
 *   cards, so lessons in progress stay attached to a deck.
 *
 * Returns the whole new deck list: levelled decks first, then new ones.
 */
export function planReorganization<C extends { id: string }>(
  decks: Array<DeckLike<C>>,
  assignments: CardAssignment[],
  makeId: () => string,
): PlannedDeck<C>[] {
  const byId = new Map(assignments.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const origin = new Map<string, string>(); // card id -> old deck id

  // Decks that already have a level stay; copies so topping up is safe.
  const kept: PlannedDeck<C>[] = decks
    .filter((deck) => isCefrLevel(deck.level))
    .map((deck) => ({ id: deck.id, name: deck.name, level: deck.level, cards: [...deck.cards] }));
  for (const deck of kept) for (const card of deck.cards) seen.add(card.id);

  type Group = { level?: CefrLevel; name: string; cards: C[] };
  const groups = new Map<string, Group>();
  const add = (key: string, level: CefrLevel | undefined, name: string, card: C) => {
    const group = groups.get(key) ?? { level, name, cards: [] };
    group.cards.push(card);
    groups.set(key, group);
  };

  for (const deck of decks) {
    if (isCefrLevel(deck.level)) continue;
    for (const card of deck.cards) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      origin.set(card.id, deck.id);
      const assignment = byId.get(card.id);
      if (assignment && isCefrLevel(assignment.level)) {
        const theme = canonicalTheme(assignment.level, assignment.theme.trim() || `${assignment.level} words`);
        add(`${assignment.level}|${themeKey(theme)}`, assignment.level, theme, card);
      } else {
        add(`unsorted|${deck.id}`, undefined, deck.name, card);
      }
    }
  }

  // Top up existing decks of the same level and theme.
  for (const [key, group] of groups) {
    if (!group.level) continue;
    for (const deck of kept) {
      if (deck.level !== group.level || themeKey(deck.name) !== themeKey(group.name)) continue;
      const room = DECK_SIZE - deck.cards.length;
      if (room > 0) deck.cards.push(...group.cards.splice(0, room));
    }
    if (!group.cards.length) groups.delete(key);
  }

  // Merge small themes within each level (unless the theme already has a deck).
  for (const [key, group] of [...groups]) {
    if (!group.level || group.cards.length >= MIN_THEME_SIZE) continue;
    if (kept.some((deck) => deck.level === group.level && themeKey(deck.name) === themeKey(group.name))) continue;
    groups.delete(key);
    for (const card of group.cards) add(`${group.level}|~more`, group.level, `More ${group.level} words`, card);
  }

  const order = (group: Group, key: string) => {
    if (!group.level) return [CEFR_LEVELS.length, 0, ''] as const;
    const level = CEFR_LEVELS.indexOf(group.level);
    const themeIndex = LEVEL_THEMES[group.level].findIndex((theme) => themeKey(theme) === themeKey(group.name));
    const rank = key.endsWith('|~more') ? 1000 : themeIndex >= 0 ? themeIndex : 500;
    return [level, rank, group.name] as const;
  };
  const sorted = [...groups].sort(([keyA, a], [keyB, b]) => {
    const [la, ra, na] = order(a, keyA);
    const [lb, rb, nb] = order(b, keyB);
    return la - lb || ra - rb || na.localeCompare(nb);
  });

  // Names already used in a level, so new decks continue the numbering.
  const taken = new Set(kept.map((deck) => `${deck.level}|${deck.name.trim().toLocaleLowerCase()}`));
  // startAt 0 = plain name first; 1 = "Theme 1", "Theme 2"…; 2 = continues
  // an existing "Theme" deck.
  const freeName = (level: CefrLevel | undefined, base: string, startAt: number) => {
    for (let n = startAt; ; n += 1) {
      const name = n === 0 ? base : `${base} ${n}`;
      const key = `${level}|${name.toLocaleLowerCase()}`;
      if (!taken.has(key)) {
        taken.add(key);
        return name;
      }
    }
  };

  const planned: PlannedDeck<C>[] = [];
  for (const [, group] of sorted) {
    const chunks: C[][] = [];
    for (let start = 0; start < group.cards.length; start += DECK_SIZE) {
      chunks.push(group.cards.slice(start, start + DECK_SIZE));
    }
    const continues = kept.some(
      (deck) => deck.level === group.level && themeKey(deck.name) === themeKey(group.name),
    );
    chunks.forEach((cards) => {
      planned.push({
        id: '',
        name: freeName(group.level, group.name, continues ? 2 : chunks.length > 1 ? 1 : 0),
        ...(group.level ? { level: group.level } : {}),
        cards,
      });
    });
  }

  // Reuse old deck ids: biggest overlaps first, each id and deck used once.
  const overlaps: Array<{ deck: number; oldId: string; count: number }> = [];
  planned.forEach((deck, index) => {
    const counts = new Map<string, number>();
    for (const card of deck.cards) {
      const oldId = origin.get(card.id)!;
      counts.set(oldId, (counts.get(oldId) ?? 0) + 1);
    }
    for (const [oldId, count] of counts) overlaps.push({ deck: index, oldId, count });
  });
  overlaps.sort((a, b) => b.count - a.count || a.deck - b.deck);
  const usedIds = new Set<string>(kept.map((deck) => deck.id));
  for (const { deck, oldId } of overlaps) {
    if (planned[deck].id || usedIds.has(oldId)) continue;
    planned[deck].id = oldId;
    usedIds.add(oldId);
  }
  for (const deck of planned) if (!deck.id) deck.id = makeId();
  return [...kept, ...planned];
}

/** Uses the catalogue's spelling when the AI returned a known theme. */
function canonicalTheme(level: CefrLevel, theme: string) {
  return LEVEL_THEMES[level].find((known) => themeKey(known) === themeKey(theme)) ?? theme.trim();
}

/** Short overview of a plan for the preview: level -> deck names and sizes. */
export function summarizePlan<C>(decks: Array<PlannedDeck<C>>) {
  return decksByLevel<C, PlannedDeck<C>>(decks)
    .filter((group) => group.decks.length)
    .map((group) => ({
      level: group.level,
      cardCount: group.cardCount,
      decks: group.decks.map((deck) => ({ name: deck.name, count: deck.cards.length })),
    }));
}

/** The shape a library had before organizing, enough to undo it later. */
export type DeckLayout = Array<{ id: string; name: string; level?: CefrLevel; cardIds: string[] }>;

export function captureLayout<C extends { id: string }>(decks: Array<DeckLike<C>>): DeckLayout {
  return decks.map((deck) => ({
    id: deck.id,
    name: deck.name,
    ...(deck.level ? { level: deck.level } : {}),
    cardIds: deck.cards.map((card) => card.id),
  }));
}

/**
 * Puts the cards back into an earlier layout, using their *current* state so
 * reviews done since organizing are kept. Cards added since then go to the
 * deck they are in now if it still exists in the layout, else the first deck.
 */
export function restoreLayout<C extends { id: string }>(
  layout: DeckLayout,
  decks: Array<DeckLike<C>>,
): PlannedDeck<C>[] {
  const current = new Map<string, C>();
  const currentDeck = new Map<string, string>();
  for (const deck of decks) {
    for (const card of deck.cards) {
      if (!current.has(card.id)) {
        current.set(card.id, card);
        currentDeck.set(card.id, deck.id);
      }
    }
  }
  const placed = new Set<string>();
  const restored: PlannedDeck<C>[] = layout.map((deck) => {
    const cards: C[] = [];
    for (const id of deck.cardIds) {
      const card = current.get(id);
      if (card && !placed.has(id)) {
        cards.push(card);
        placed.add(id);
      }
    }
    return { id: deck.id, name: deck.name, ...(deck.level ? { level: deck.level } : {}), cards };
  });
  for (const [id, card] of current) {
    if (placed.has(id)) continue;
    const target = restored.find((deck) => deck.id === currentDeck.get(id)) ?? restored[0];
    target?.cards.push(card);
  }
  return restored;
}
