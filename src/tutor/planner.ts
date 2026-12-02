import { cardStrength, isDue, normalizeAnswer, practiceWeight } from '../lib/learning.ts';
import { curriculumFor, goalsForLevel } from './curriculum.ts';
import { dominantScript, scriptForLanguage } from './language.ts';
import {
  supportFor,
  weakGrammar,
  wordsToReinforce,
  type LearnerModel,
} from './learnerModel.ts';
import type {
  Support,
  CefrLevel,
  CurriculumGoal,
  Lesson,
  LessonHistoryEntry,
  LessonPlan,
  TargetWord,
  WarmupItem,
  WordRole,
} from './types.ts';

/**
 * The lesson planner: decides *what* a lesson teaches. It is deterministic
 * given its inputs (randomness is injected), so the AI only ever fills in
 * content for a plan made here, never chooses the curriculum itself.
 */

export type PlannerCard = {
  id: string;
  term: string;
  translation: string;
  known: number;
  missed: number;
  streak: number;
  ease: number;
  nextReviewAt: string;
};

/**
 * Starting mix of practice targets: familiar material in new contexts,
 * reinforcement of weak material, and new material. Tunable, not a rule.
 */
export const TARGET_MIX: Record<WordRole, number> = {
  familiar: 0.7,
  weak: 0.2,
  new: 0.1,
};

export const MAX_TARGET_WORDS = 10;
export const MAX_WARMUP_ITEMS = 5;
export const MAX_KNOWN_TERMS = 60;
export const DEFAULT_EXERCISE_COUNT = 8;

export function wordRole(card: PlannerCard): WordRole {
  const strength = cardStrength(card);
  if (strength === 'new') return 'new';
  if (strength === 'needs-work') return 'weak';
  return 'familiar';
}

/**
 * Picks the next goal: the first goal at this level the learner has not done
 * yet, otherwise the one done longest ago. History is evidence of exposure,
 * not mastery — mastery decisions belong to the learner model (Phase 2).
 */
export function chooseGoal(
  goals: CurriculumGoal[],
  level: CefrLevel,
  history: Array<Pick<LessonHistoryEntry, 'goalId' | 'completedAt' | 'status'>>,
): CurriculumGoal {
  const candidates = goalsForLevel(goals, level);
  const lastDone = new Map<string, number>();

  for (const entry of history) {
    if (entry.status !== 'completed') continue;
    const at = Date.parse(entry.completedAt) || 0;
    lastDone.set(entry.goalId, Math.max(lastDone.get(entry.goalId) ?? 0, at));
  }

  const fresh = candidates.find((goal) => !lastDone.has(goal.id));
  if (fresh) return fresh;

  return candidates.reduce((oldest, goal) =>
    (lastDone.get(goal.id) ?? 0) < (lastDone.get(oldest.id) ?? 0)
      ? goal
      : oldest,
  );
}

function takeRandom<T>(items: T[], count: number, random: () => number) {
  const pool = [...items];
  const picked: T[] = [];
  while (pool.length && picked.length < count) {
    picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  }
  return picked;
}

/**
 * Selects target words with the 70/20/10 mix. When a pool runs short (a new
 * deck has no familiar words yet), the gap is filled from the other pools so
 * a lesson always has enough material.
 */
export function selectTargetWords(
  cards: PlannerCard[],
  {
    max = MAX_TARGET_WORDS,
    now = new Date(),
    random = Math.random,
    reinforce = [],
  }: {
    max?: number;
    now?: Date;
    random?: () => number;
    /** Normalised terms the learner model says need another pass. */
    reinforce?: string[];
  } = {},
): TargetWord[] {
  const usable = cards.filter((card) => card.term.trim());
  const boosted = new Set(reinforce);
  // Words the learner got wrong in recent lessons count as weak even when
  // their flashcard looks fine: the card tests recognition, the lesson use.
  const roleOf = (card: PlannerCard): WordRole =>
    boosted.has(normalizeAnswer(card.term)) ? 'weak' : wordRole(card);
  const total = Math.min(max, usable.length);
  if (!total) return [];

  const byWeight = (a: PlannerCard, b: PlannerCard) =>
    practiceWeight(b, now) - practiceWeight(a, now);
  const pools: Record<WordRole, PlannerCard[]> = {
    familiar: usable.filter((card) => roleOf(card) === 'familiar'),
    weak: usable
      .filter((card) => roleOf(card) === 'weak')
      .sort((a, b) => {
        // Reinforced words first, then by flashcard weakness.
        const boost =
          Number(boosted.has(normalizeAnswer(b.term))) -
          Number(boosted.has(normalizeAnswer(a.term)));
        return boost || byWeight(a, b);
      }),
    new: usable.filter((card) => roleOf(card) === 'new'),
  };

  const quota: Record<WordRole, number> = {
    weak: Math.round(total * TARGET_MIX.weak),
    new: Math.round(total * TARGET_MIX.new),
    familiar: 0,
  };
  quota.familiar = total - quota.weak - quota.new;

  const picked: Array<{ card: PlannerCard; role: WordRole }> = [];
  const take = (role: WordRole, count: number) => {
    const pool = pools[role];
    // Weak words are taken weakest-first; the others at random so repeated
    // lessons on the same deck do not always use the same words.
    const chosen =
      role === 'weak' ? pool.slice(0, count) : takeRandom(pool, count, random);
    for (const card of chosen) {
      pool.splice(pool.indexOf(card), 1);
      picked.push({ card, role });
    }
  };

  take('familiar', quota.familiar);
  take('weak', quota.weak);
  take('new', quota.new);

  for (const role of ['weak', 'familiar', 'new'] as WordRole[]) {
    if (picked.length >= total) break;
    take(role, total - picked.length);
  }

  return picked.map(({ card, role }) => ({
    cardId: card.id,
    term: card.term.trim(),
    translation: card.translation.trim(),
    role,
  }));
}

/**
 * Warm-up cards: the lesson's weak target words first, then due ones, then
 * the rest — a short recall pass, not a second flashcard session.
 */
export function selectWarmupCards(
  cards: PlannerCard[],
  targets: TargetWord[],
  { max = MAX_WARMUP_ITEMS, now = new Date() }: { max?: number; now?: Date } = {},
) {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const seen = (card: PlannerCard) => card.known + card.missed > 0;
  const rank = (card: PlannerCard) =>
    (wordRole(card) === 'weak' ? 100 : 0) +
    (isDue(card, now) ? 10 : 0) +
    practiceWeight(card, now);

  const targetCards = targets
    .map((target) => byId.get(target.cardId))
    .filter((card): card is PlannerCard => Boolean(card) && seen(card!))
    .sort((a, b) => rank(b) - rank(a));
  const others = cards
    .filter((card) => seen(card) && !targets.some((t) => t.cardId === card.id))
    .sort((a, b) => rank(b) - rank(a));

  const chosen = [...targetCards, ...others].slice(0, max);
  // A brand-new deck has nothing seen yet; warm up on target words anyway.
  if (!chosen.length) {
    return targets
      .slice(0, max)
      .map((target) => byId.get(target.cardId))
      .filter((card): card is PlannerCard => Boolean(card));
  }
  return chosen;
}

export function buildWarmup(cards: PlannerCard[]): WarmupItem[] {
  return cards.map((card, index) => {
    // Recognition first, then recall: easing in before asking for production.
    const direction = index % 2 === 0 ? 'to-native' : 'to-learning';
    return {
      id: `warmup-${card.id}`,
      cardId: card.id,
      direction,
      prompt: direction === 'to-native' ? card.term : card.translation,
      answer: direction === 'to-native' ? card.translation : card.term,
    };
  });
}

type HistoryForPlanning = Pick<
  LessonHistoryEntry,
  'goalId' | 'completedAt' | 'status'
> & { focusGrammarId?: string };

/**
 * Picks the goal and says why. A weak grammar topic is revisited through a
 * goal that uses it — but never twice in a row, so new material keeps coming
 * (the brief's 70/20/10 balance at the level of lessons).
 */
export function chooseAdaptiveGoal(
  goals: CurriculumGoal[],
  level: CefrLevel,
  history: HistoryForPlanning[],
  model: LearnerModel | null,
): { goal: CurriculumGoal; focusGrammarId: string; reasons: string[] } {
  const completed = history.filter((entry) => entry.status === 'completed');
  const last = completed.reduce<HistoryForPlanning | null>(
    (latest, entry) =>
      !latest || Date.parse(entry.completedAt) > Date.parse(latest.completedAt) ? entry : latest,
    null,
  );
  const candidates = goalsForLevel(goals, level);

  if (!last?.focusGrammarId) {
    for (const topic of weakGrammar(model)) {
      const review = candidates.filter((goal) =>
        goal.grammar.some((point) => point.id === topic.id),
      );
      if (!review.length) continue;
      const goal = chooseGoal(review, level, history);
      const percent = Math.round((topic.mastery.score ?? 0) * 100);
      return {
        goal,
        focusGrammarId: topic.id,
        reasons: [`Revisiting “${topic.label}”: about ${percent}% right on your own so far.`],
      };
    }
  }

  const goal = chooseGoal(goals, level, history);
  const done = completed.some((entry) => entry.goalId === goal.id);
  return {
    goal,
    focusGrammarId: '',
    reasons: [done ? `Practising a goal you have done before, at ${level}.` : `Next new goal at ${level}.`],
  };
}

const EXERCISES_BY_SUPPORT: Record<Support, number> = { more: 7, standard: 8, stretch: 9 };

export function planLesson({
  cards,
  languageName,
  level,
  history,
  goalId,
  model = null,
  now = new Date(),
  random = Math.random,
}: {
  cards: PlannerCard[];
  languageName: string;
  level: CefrLevel;
  history: HistoryForPlanning[];
  goalId?: string;
  model?: LearnerModel | null;
  now?: Date;
  random?: () => number;
}): LessonPlan {
  const goals = curriculumFor(languageName);
  const chosen = goalId ? goals.find((item) => item.id === goalId) : undefined;
  const adaptive = chosen
    ? { goal: chosen, focusGrammarId: '', reasons: ['You chose this goal.'] }
    : chooseAdaptiveGoal(goals, level, history, model);
  const goal = adaptive.goal;
  const reasons = [...adaptive.reasons];

  const reinforce = wordsToReinforce(model);
  const targetWords = selectTargetWords(cards, { now, random, reinforce });
  const reinforced = targetWords.filter((word) =>
    reinforce.includes(normalizeAnswer(word.term)),
  ).length;
  if (reinforced) {
    reasons.push(
      `Bringing back ${reinforced} word${reinforced === 1 ? '' : 's'} you found hard recently.`,
    );
  }

  const support = supportFor(model);
  if (support === 'more') {
    reasons.push('Recent lessons were demanding, so this one gives more support.');
  } else if (support === 'stretch') {
    reasons.push('You have been doing very well, so this one asks a bit more of you.');
  }

  // Mistakes in the learning language get another chance inside the lesson.
  const learningScript = scriptForLanguage(languageName);
  const recycleErrors = (model?.recentErrors ?? [])
    .filter(
      (error) =>
        error.response &&
        error.correction &&
        normalizeAnswer(error.response) !== normalizeAnswer(error.correction) &&
        (!learningScript || dominantScript(error.correction) === learningScript),
    )
    .slice(0, 4)
    .map((error) => ({ wrong: error.response, correct: error.correction }));

  const warmupCards = selectWarmupCards(cards, targetWords, { now });
  const targetIds = new Set(targetWords.map((word) => word.cardId));
  const knownTerms = cards
    .filter((card) => !targetIds.has(card.id) && wordRole(card) !== 'new')
    .map((card) => card.term.trim())
    .filter(Boolean)
    .slice(0, MAX_KNOWN_TERMS);

  return {
    goal,
    level,
    targetWords,
    knownTerms,
    warmupCardIds: warmupCards.map((card) => card.id),
    exerciseCount: EXERCISES_BY_SUPPORT[support] ?? DEFAULT_EXERCISE_COUNT,
    support,
    focusGrammarId: adaptive.focusGrammarId,
    recycleErrors,
    reasons,
  };
}

export function createLesson({
  plan,
  cards,
  id,
  languageId,
  languageName,
  motherTongue,
  deckId,
  now = new Date(),
}: {
  plan: LessonPlan;
  cards: PlannerCard[];
  id: string;
  languageId: string;
  languageName: string;
  motherTongue: string;
  deckId: string;
  now?: Date;
}): Lesson {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const warmupCards = plan.warmupCardIds
    .map((cardId) => byId.get(cardId))
    .filter((card): card is PlannerCard => Boolean(card));

  return {
    id,
    version: 1,
    createdAt: now.toISOString(),
    languageId,
    languageName,
    motherTongue,
    deckId,
    level: plan.level,
    goal: plan.goal,
    objective: plan.goal.canDo,
    targetWords: plan.targetWords,
    knownTerms: plan.knownTerms,
    exerciseCount: plan.exerciseCount,
    warmup: buildWarmup(warmupCards),
    content: null,
    support: plan.support,
    focusGrammarId: plan.focusGrammarId,
    recycleErrors: plan.recycleErrors,
    reasons: plan.reasons,
  };
}
