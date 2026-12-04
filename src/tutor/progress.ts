import { cardStrength, normalizeAnswer } from '../lib/learning.ts';
import { curriculumFor, levelIndex } from './curriculum.ts';
import type { LearnerModel } from './learnerModel.ts';
import type {
  CefrLevel,
  CurriculumGoal,
  ErrorRecord,
  LessonHistoryEntry,
} from './types.ts';

/**
 * What the Progress tab shows, computed from lesson history, the learner
 * model and the flashcards. Pure, so every rule here is tested and stated in
 * one place (brief §12).
 */

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- can-do map

export type CanDoStatus =
  | 'not_started'
  | 'learning'
  | 'practicing'
  | 'achieved'
  | 'needs_review';

export type CanDoItem = {
  goal: CurriculumGoal;
  status: CanDoStatus;
  lessons: number;
  lastAt: string;
  /** One plain sentence on why the item has this status. */
  reason: string;
};

/** A real task done independently: achieved, and most answers on one's own. */
export const ACHIEVED_INDEPENDENT_RATE = 0.75;
/** An ability not shown for this long is due for review. */
export const REVIEW_AFTER_DAYS = 30;

function independentRate(entry: LessonHistoryEntry) {
  return entry.itemsTotal >= 4 ? entry.itemsIndependent / entry.itemsTotal : null;
}

/**
 * Status of each communicative goal. An ability counts as achieved only when
 * the learner has *shown* it in the real-life task — never just by finishing a
 * lesson (brief §12): one task achieved with ≥75% of answers on their own, or
 * the task achieved in two lessons. It then needs review after 30 days without
 * showing it again, or when a grammar topic it relies on has become weak.
 */
export function canDoMap({
  goals,
  history,
  model,
  now = new Date(),
}: {
  goals: CurriculumGoal[];
  history: LessonHistoryEntry[];
  model: LearnerModel | null;
  now?: Date;
}): CanDoItem[] {
  const weakTopics = new Set(
    (model?.grammar ?? [])
      .filter((topic) => topic.mastery.status === 'weak')
      .map((topic) => topic.id),
  );

  return goals.map((goal) => {
    const entries = history
      .filter((entry) => entry.goalId === goal.id && entry.status === 'completed')
      .sort((a, b) => Date.parse(a.completedAt) - Date.parse(b.completedAt));
    const lastAt = entries[entries.length - 1]?.completedAt ?? '';
    const base = { goal, lessons: entries.length, lastAt };

    if (!entries.length) {
      return { ...base, status: 'not_started', reason: 'No lesson on this yet.' };
    }

    const achievedTasks = entries.filter((entry) => entry.taskOverall === 'achieved');
    const strongTask = achievedTasks.find(
      (entry) => (independentRate(entry) ?? 0) >= ACHIEVED_INDEPENDENT_RATE,
    );
    const achieved = Boolean(strongTask) || achievedTasks.length >= 2;

    if (achieved) {
      const lastShown = achievedTasks[achievedTasks.length - 1].completedAt;
      const days = (now.getTime() - Date.parse(lastShown)) / DAY_MS;
      const weak = goal.grammar.find((point) => weakTopics.has(point.id));
      if (days > REVIEW_AFTER_DAYS) {
        return {
          ...base,
          status: 'needs_review',
          reason: `Last shown ${Math.floor(days)} days ago.`,
        };
      }
      if (weak) {
        return {
          ...base,
          status: 'needs_review',
          reason: `“${weak.label}” has become hard again.`,
        };
      }
      return { ...base, status: 'achieved', reason: 'Shown on your own in the real-life task.' };
    }

    if (entries.some((entry) => entry.taskOverall === 'achieved' || entry.taskOverall === 'partly')) {
      return {
        ...base,
        status: 'practicing',
        reason: 'The task went partly or with help — one more independent try.',
      };
    }
    return { ...base, status: 'learning', reason: 'Lessons done; the real-life task is still ahead.' };
  });
}

export type LevelCoverage = {
  level: CefrLevel;
  achieved: number;
  total: number;
};

/** Abilities achieved per CEFR level the curriculum covers. */
export function levelCoverage(items: CanDoItem[]): LevelCoverage[] {
  const levels = Array.from(new Set(items.map((item) => item.goal.level))).sort(
    (a, b) => levelIndex(a) - levelIndex(b),
  );
  return levels.map((level) => {
    const atLevel = items.filter((item) => item.goal.level === level);
    return {
      level,
      total: atLevel.length,
      achieved: atLevel.filter((item) => item.status === 'achieved').length,
    };
  });
}

// ---------------------------------------------------------------- vocabulary

export type VocabularyCard = {
  term: string;
  known: number;
  missed: number;
  streak: number;
  ease: number;
};

export type VocabularyCounts = {
  total: number;
  /** Understood when seen: a card answered right, or recognised in a lesson. */
  recognised: number;
  /** Produced from memory: a strong card, or recalled reliably in lessons. */
  recalled: number;
  /** Used unprompted in a conversation or writing task. */
  usedIndependently: number;
};

/**
 * Counts each distinct word once, combining flashcards and lessons, so a word
 * practised in both is never counted twice. The levels nest: a word used
 * independently also counts as recalled and recognised.
 */
export function vocabularyCounts(
  cards: VocabularyCard[],
  model: LearnerModel | null,
): VocabularyCounts {
  type Entry = { recognised: boolean; recalled: boolean; used: boolean };
  const words = new Map<string, Entry>();
  const entry = (term: string) => {
    const key = normalizeAnswer(term);
    if (!key) return null;
    const existing = words.get(key) ?? { recognised: false, recalled: false, used: false };
    words.set(key, existing);
    return existing;
  };
  const solid = (score: number | null) => score !== null && score >= 0.75;

  for (const card of cards) {
    const word = entry(card.term);
    if (!word) continue;
    if (card.known > 0) word.recognised = true;
    if (cardStrength(card) === 'strong') word.recalled = true;
  }
  for (const known of model?.words ?? []) {
    const word = entry(known.term);
    if (!word) continue;
    if (solid(known.recognition.score) || solid(known.contextual.score)) word.recognised = true;
    if (solid(known.recall.score)) word.recalled = true;
    if (known.active.attempts > 0) word.used = true;
  }

  let recognised = 0;
  let recalled = 0;
  let usedIndependently = 0;
  for (const word of words.values()) {
    if (word.used) usedIndependently += 1;
    if (word.used || word.recalled) recalled += 1;
    if (word.used || word.recalled || word.recognised) recognised += 1;
  }
  return { total: words.size, recognised, recalled, usedIndependently };
}

// ---------------------------------------------------------------- mistakes

export type MistakeGroup = {
  label: string;
  count: number;
  example: { response: string; correction: string };
};

const ERROR_LABELS: Record<ErrorRecord['errorType'], string> = {
  none: 'Other',
  spelling: 'Spelling',
  accent: 'Accent marks',
  grammar: 'Grammar',
  vocabulary: 'Word choice',
  word_order: 'Word order',
  meaning: 'Meaning',
  other: 'Other',
};

/**
 * Mistakes grouped by grammar topic (named from the curriculum when it is an
 * id) or, without one, by kind of error — most frequent first, each with its
 * most recent example.
 */
export function frequentMistakes(
  history: LessonHistoryEntry[],
  languageName: string,
  limit = 5,
): MistakeGroup[] {
  const labels = new Map<string, string>();
  for (const goal of curriculumFor(languageName)) {
    for (const point of goal.grammar) labels.set(point.id, point.label);
  }

  const groups = new Map<string, MistakeGroup & { lastAt: number }>();
  for (const entry of history) {
    for (const error of entry.errors) {
      // "I don't know" without an answer is a gap, not a mistake pattern.
      if (!error.response.trim()) continue;
      const label = error.grammarTopic
        ? labels.get(error.grammarTopic) ?? error.grammarTopic
        : ERROR_LABELS[error.errorType];
      const at = Date.parse(error.at) || 0;
      const group = groups.get(label) ?? {
        label,
        count: 0,
        example: { response: error.response, correction: error.correction },
        lastAt: 0,
      };
      group.count += 1;
      if (at >= group.lastAt) {
        group.lastAt = at;
        group.example = { response: error.response, correction: error.correction };
      }
      groups.set(label, group);
    }
  }
  return Array.from(groups.values())
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)
    .slice(0, limit)
    .map(({ label, count, example }) => ({ label, count, example }));
}

// ---------------------------------------------------------------- trends

export type WeekTrend = {
  /** Monday of the week, YYYY-MM-DD. */
  weekStart: string;
  lessons: number;
  /** Lesson answers right on one's own that week, or null without lessons. */
  independentRate: number | null;
  /** All practice units that week: flashcards and lesson answers. */
  practice: number;
};

function dateKey(date: Date) {
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function mondayOf(date: Date) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

/** The last `weeks` weeks, oldest first, including the current one. */
export function weeklyTrend({
  history,
  practiceByDay,
  now = new Date(),
  weeks = 8,
}: {
  history: LessonHistoryEntry[];
  practiceByDay: Record<string, number>;
  now?: Date;
  weeks?: number;
}): WeekTrend[] {
  const thisMonday = mondayOf(now);
  const result: WeekTrend[] = [];

  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    const start = new Date(thisMonday);
    start.setDate(start.getDate() - offset * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);

    const lessons = history.filter((entry) => {
      const at = Date.parse(entry.completedAt);
      return entry.status === 'completed' && at >= start.getTime() && at < end.getTime();
    });
    const total = lessons.reduce((sum, entry) => sum + entry.itemsTotal, 0);
    const independent = lessons.reduce((sum, entry) => sum + entry.itemsIndependent, 0);

    let practice = 0;
    for (let day = 0; day < 7; day += 1) {
      const date = new Date(start);
      date.setDate(date.getDate() + day);
      practice += practiceByDay[dateKey(date)] ?? 0;
    }

    result.push({
      weekStart: dateKey(start),
      lessons: lessons.length,
      independentRate: total ? independent / total : null,
      practice,
    });
  }
  return result;
}

// ---------------------------------------------------------------- next step

export type NextAction =
  | { kind: 'resume_lesson'; title: string; detail: string }
  | { kind: 'review_due'; title: string; detail: string }
  | { kind: 'start_lesson'; title: string; detail: string }
  | { kind: 'strengthen'; title: string; detail: string }
  | { kind: 'add_cards'; title: string; detail: string }
  | { kind: 'done'; title: string; detail: string };

/**
 * One clear suggestion for Today (brief §3): finish what was started, then
 * what is due, then today's lesson, then weak words. Nothing is pushed once
 * the day's work is done.
 */
export function nextBestAction({
  cardCount,
  unfinishedLesson,
  dueCards,
  lessonDoneToday,
  weakWords,
}: {
  cardCount: number;
  unfinishedLesson: string | null;
  dueCards: number;
  lessonDoneToday: boolean;
  weakWords: number;
}): NextAction {
  if (!cardCount) {
    return { kind: 'add_cards', title: 'Add your first words', detail: 'Lessons and reviews are built from your cards.' };
  }
  if (unfinishedLesson) {
    return { kind: 'resume_lesson', title: 'Finish your lesson', detail: unfinishedLesson };
  }
  if (dueCards > 0) {
    return {
      kind: 'review_due',
      title: `Review ${dueCards} due card${dueCards === 1 ? '' : 's'}`,
      detail: 'A few minutes now keeps them from slipping.',
    };
  }
  if (!lessonDoneToday) {
    return { kind: 'start_lesson', title: "Start today's lesson", detail: 'About 20 minutes, built around your words.' };
  }
  if (weakWords > 0) {
    return {
      kind: 'strengthen',
      title: `Strengthen ${weakWords} weak word${weakWords === 1 ? '' : 's'}`,
      detail: 'Optional extra practice from all your decks.',
    };
  }
  return { kind: 'done', title: "You're done for today", detail: 'Anything more is a bonus.' };
}
