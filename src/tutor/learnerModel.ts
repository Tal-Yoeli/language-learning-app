import { cardStrength, normalizeAnswer, type CardStrength } from '../lib/learning.ts';
import type { Recommendation } from './assessment.ts';
import { curriculumFor, levelIndex } from './curriculum.ts';
import {
  CEFR_LEVELS,
  type CefrLevel,
  type ErrorRecord,
  type LessonHistoryEntry,
  type Skill,
  type Support,
  type WordKnowledgeKind,
} from './types.ts';

/**
 * The learner model (brief §6): what the app believes about the learner,
 * rebuilt on demand from recorded lesson evidence and the flashcards.
 *
 * Deliberately simple and explainable — a recency-weighted success rate per
 * skill, grammar topic and word-knowledge kind. Two rules matter more than
 * the formula:
 *  - Too little evidence means "not assessed", never an invented score.
 *  - Nothing changes from a single lesson: difficulty decisions need several
 *    answers across at least two lessons.
 */

export const SKILLS: Skill[] = [
  'reading',
  'listening',
  'speaking',
  'writing',
  'grammar',
  'vocabulary',
  'fluency',
];

/** Fewer answers than this and an area is shown as "not assessed". */
export const MIN_ATTEMPTS = 4;
/** The difficulty controller needs this much evidence before it acts. */
export const MIN_ATTEMPTS_FOR_CONTROL = 8;
export const MIN_LESSONS_FOR_CONTROL = 2;
/** Each answer counts half as much as one twelve answers newer. */
const HALF_LIFE = 12;

export type MasteryStatus = 'not_assessed' | 'weak' | 'developing' | 'solid' | 'strong';

export type Mastery = {
  attempts: number;
  lessons: number;
  /** Recency-weighted share of success (0..1); null when not assessed. */
  score: number | null;
  status: MasteryStatus;
  /** Recent half minus older half, once there is enough evidence. */
  trend: number | null;
  lastAt: string;
};

type Sample = { score: number; at: string; lessonId: string };

export function masteryFrom(samples: Sample[]): Mastery {
  const sorted = [...samples].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const attempts = sorted.length;
  const lessons = new Set(sorted.map((sample) => sample.lessonId)).size;
  const lastAt = sorted[0]?.at ?? '';

  if (attempts < MIN_ATTEMPTS) {
    return { attempts, lessons, score: null, status: 'not_assessed', trend: null, lastAt };
  }

  let weighted = 0;
  let total = 0;
  sorted.forEach((sample, index) => {
    const weight = 0.5 ** (index / HALF_LIFE);
    weighted += weight * sample.score;
    total += weight;
  });
  const score = weighted / total;

  const mean = (list: Sample[]) =>
    list.reduce((sum, sample) => sum + sample.score, 0) / list.length;
  const half = Math.floor(attempts / 2);
  const trend =
    attempts >= MIN_ATTEMPTS_FOR_CONTROL
      ? mean(sorted.slice(0, half)) - mean(sorted.slice(half))
      : null;

  return { attempts, lessons, score, status: statusFor(score), trend, lastAt };
}

/** Same bands as the brief's difficulty thresholds. */
export function statusFor(score: number): MasteryStatus {
  if (score < 0.6) return 'weak';
  if (score < 0.75) return 'developing';
  if (score <= 0.9) return 'solid';
  return 'strong';
}

/**
 * The difficulty controller for one area (brief §7). Same thresholds as the
 * per-lesson recommendation, but only over evidence from several lessons.
 */
export function controlFor(mastery: Mastery): Recommendation {
  if (
    mastery.score === null ||
    mastery.attempts < MIN_ATTEMPTS_FOR_CONTROL ||
    mastery.lessons < MIN_LESSONS_FOR_CONTROL
  ) {
    return 'not_enough_data';
  }
  if (mastery.score > 0.9) return 'raise';
  if (mastery.score >= 0.75) return 'keep';
  if (mastery.score >= 0.6) return 'reinforce';
  return 'ease';
}

export type WordKnowledge = {
  term: string;
  card: CardStrength | null;
} & Record<WordKnowledgeKind, Mastery>;

export type GrammarMastery = { id: string; label: string; mastery: Mastery };

export type LearnerModel = {
  languageId: string;
  lessonsCompleted: number;
  lessonsAbandoned: number;
  skills: Record<Skill, Mastery>;
  /** Assessed topics weakest first, then not-yet-assessed ones. */
  grammar: GrammarMastery[];
  words: WordKnowledge[];
  /** Core lesson practice combined; drives the lesson's support level. */
  overall: Mastery;
  /** Most recent distinct mistakes, newest first. */
  recentErrors: ErrorRecord[];
  /** Completed lessons per CEFR level. */
  lessonsByLevel: Record<CefrLevel, number>;
};

export type ModelCard = {
  term: string;
  known: number;
  missed: number;
  streak: number;
  ease: number;
};

const WORD_KINDS: WordKnowledgeKind[] = [
  'recognition',
  'recall',
  'contextual',
  'active',
  'listening',
];
/** Skills that make up ordinary lesson practice (not the task, not audio). */
const CORE_SKILLS: Skill[] = ['grammar', 'vocabulary', 'writing', 'reading'];

export function buildLearnerModel({
  history,
  languageId,
  languageName,
  cards = [],
}: {
  history: LessonHistoryEntry[];
  languageId: string;
  languageName: string;
  cards?: ModelCard[];
}): LearnerModel {
  const entries = history.filter((entry) => entry.languageId === languageId);
  const completed = entries.filter((entry) => entry.status === 'completed');

  const bySkill = new Map<Skill, Sample[]>();
  const byGrammar = new Map<string, Sample[]>();
  const byWord = new Map<string, { term: string; kinds: Map<WordKnowledgeKind, Sample[]> }>();
  const core: Sample[] = [];

  for (const entry of entries) {
    for (const item of entry.evidence ?? []) {
      const sample = { score: item.score, at: item.at, lessonId: entry.lessonId };
      push(bySkill, item.skill, sample);
      if (item.grammarId) push(byGrammar, item.grammarId, sample);
      if (CORE_SKILLS.includes(item.skill) && item.exerciseType !== 'task') core.push(sample);
      if (item.word && item.knowledge) {
        const key = normalizeAnswer(item.word);
        const word = byWord.get(key) ?? { term: item.word, kinds: new Map() };
        push(word.kinds, item.knowledge, sample);
        byWord.set(key, word);
      }
    }
  }

  const skills = Object.fromEntries(
    SKILLS.map((skill) => [skill, masteryFrom(bySkill.get(skill) ?? [])]),
  ) as Record<Skill, Mastery>;

  const labels = new Map<string, string>();
  for (const goal of curriculumFor(languageName)) {
    for (const point of goal.grammar) labels.set(point.id, point.label);
  }
  const grammar = Array.from(byGrammar, ([id, samples]) => ({
    id,
    label: labels.get(id) ?? id,
    mastery: masteryFrom(samples),
  })).sort((a, b) => {
    const left = a.mastery.score ?? Number.POSITIVE_INFINITY;
    const right = b.mastery.score ?? Number.POSITIVE_INFINITY;
    return left - right;
  });

  const cardByTerm = new Map(cards.map((card) => [normalizeAnswer(card.term), card]));
  const words: WordKnowledge[] = Array.from(byWord, ([key, word]) => {
    const card = cardByTerm.get(key);
    return {
      term: word.term,
      card: card ? cardStrength(card) : null,
      ...(Object.fromEntries(
        WORD_KINDS.map((kind) => [kind, masteryFrom(word.kinds.get(kind) ?? [])]),
      ) as Record<WordKnowledgeKind, Mastery>),
    };
  });

  const seen = new Set<string>();
  const recentErrors: ErrorRecord[] = [];
  for (const entry of [...completed].reverse()) {
    for (const error of [...entry.errors].reverse()) {
      const key = normalizeAnswer(error.correction);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      recentErrors.push(error);
    }
    if (recentErrors.length >= 8) break;
  }

  const lessonsByLevel = Object.fromEntries(
    CEFR_LEVELS.map((level) => [
      level,
      completed.filter((entry) => entry.level === level).length,
    ]),
  ) as Record<CefrLevel, number>;

  return {
    languageId,
    lessonsCompleted: completed.length,
    lessonsAbandoned: entries.length - completed.length,
    skills,
    grammar,
    words,
    overall: masteryFrom(core),
    recentErrors: recentErrors.slice(0, 8),
    lessonsByLevel,
  };
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** How much scaffolding the next lesson should give. */
export function supportFor(model: LearnerModel | null): Support {
  if (!model) return 'standard';
  const control = controlFor(model.overall);
  if (control === 'ease') return 'more';
  if (control === 'raise') return 'stretch';
  return 'standard';
}

/** Topics that need another pass: assessed and below "solid". */
export function weakGrammar(model: LearnerModel | null) {
  return (model?.grammar ?? []).filter(
    (topic) => topic.mastery.status === 'weak' || topic.mastery.status === 'developing',
  );
}

/**
 * A suggestion — never an automatic change — to move up a level, once the
 * learner has done several lessons at this level and is consistently strong.
 */
export const LESSONS_BEFORE_LEVEL_UP = 3;

export function levelUpSuggestion(
  model: LearnerModel | null,
  level: CefrLevel,
): CefrLevel | null {
  if (!model) return null;
  const next = CEFR_LEVELS[levelIndex(level) + 1];
  if (!next) return null;
  if (model.lessonsByLevel[level] < LESSONS_BEFORE_LEVEL_UP) return null;
  return controlFor(model.overall) === 'raise' ? next : null;
}

/** Words the learner recently got wrong or struggles to use in context. */
export function wordsToReinforce(model: LearnerModel | null) {
  if (!model) return [];
  const terms = new Set<string>();
  for (const error of model.recentErrors) {
    if (error.word) terms.add(normalizeAnswer(error.word));
  }
  for (const word of model.words) {
    if (word.contextual.status === 'weak' || word.recall.status === 'weak') {
      terms.add(normalizeAnswer(word.term));
    }
  }
  return Array.from(terms);
}
