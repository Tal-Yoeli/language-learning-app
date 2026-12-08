import type { Grade } from '../lib/learning.ts';
import { ACCEPTED_VERDICTS as ACCEPTED } from './types.ts';
import { textUsesWord } from './language.ts';
import type {
  Attempt,
  EvidenceItem,
  WordKnowledgeKind,
  ErrorRecord,
  Lesson,
  LessonHistoryEntry,
  LessonProgress,
  LessonRating,
} from './types.ts';

/**
 * Turns what happened in a lesson into stored evidence and a recommendation.
 * Pure, so the rules are testable and explainable.
 */

/** Accepted on the first try, without a hint or a revealed answer. */
export function isIndependent(attempt: Attempt) {
  return (
    attempt.accepted &&
    attempt.tries <= 1 &&
    attempt.hintsUsed === 0 &&
    !attempt.revealed
  );
}

export type LessonScore = {
  total: number;
  accepted: number;
  independent: number;
  hintsUsed: number;
  /** independent / total, or null when there is too little evidence. */
  independentRate: number | null;
};

export const MIN_ITEMS_FOR_RECOMMENDATION = 4;

export function scoreAttempts(attempts: Attempt[]): LessonScore {
  // "I don't know" is recorded as an attempt and counts as not accepted;
  // only activities skipped as a whole leave no attempts behind.
  const scored = attempts;
  const total = scored.length;
  const accepted = scored.filter((attempt) => attempt.accepted).length;
  const independent = scored.filter(isIndependent).length;
  return {
    total,
    accepted,
    independent,
    hintsUsed: scored.reduce((sum, attempt) => sum + attempt.hintsUsed, 0),
    independentRate:
      total >= MIN_ITEMS_FOR_RECOMMENDATION ? independent / total : null,
  };
}

export type Recommendation =
  | 'raise'
  | 'keep'
  | 'reinforce'
  | 'ease'
  | 'not_enough_data';

/**
 * Initial thresholds from the product brief. This only *suggests* the next
 * step; the learner's level is never changed from a single lesson.
 */
export function recommendNext(score: LessonScore): Recommendation {
  const rate = score.independentRate;
  if (rate === null) return 'not_enough_data';
  if (rate > 0.9) return 'raise';
  if (rate >= 0.75) return 'keep';
  if (rate >= 0.6) return 'reinforce';
  return 'ease';
}

export const RECOMMENDATION_TEXT: Record<Recommendation, string> = {
  raise:
    'This felt comfortable. Next time try the next goal or a harder level.',
  keep: 'Good level of challenge. Continue with the next goal.',
  reinforce:
    'Solid, with a few gaps. The next lesson should revisit today’s weak points.',
  ease: 'This was demanding. Repeat this goal or pick an easier one, with more support.',
  not_enough_data: 'Not enough answers to judge the difficulty yet.',
};

/**
 * Flashcard grades from the warm-up. Only the warm-up feeds spaced repetition
 * (decision D1), so the rest of the lesson cannot double count.
 */
export function warmupGrades(attempts: Attempt[]) {
  const grades = new Map<string, Grade>();
  for (const attempt of attempts) {
    if (attempt.stage !== 'warmup' || !attempt.cardId) continue;
    const grade: Grade = !attempt.accepted || attempt.revealed
      ? 'again'
      : isIndependent(attempt)
        ? 'good'
        : 'hard';
    // The worst evidence for a card wins.
    const order: Grade[] = ['again', 'hard', 'good', 'easy'];
    const current = grades.get(attempt.cardId);
    if (!current || order.indexOf(grade) < order.indexOf(current)) {
      grades.set(attempt.cardId, grade);
    }
  }
  return grades;
}

export function collectErrors(progress: LessonProgress): ErrorRecord[] {
  const fromAttempts: ErrorRecord[] = [];
  const record = (
    attempt: Attempt,
    response: string,
    feedback: Attempt['feedback'],
  ) =>
    fromAttempts.push({
      // "I don't know" has no error category, but it is still a gap to revisit.
      errorType: feedback.errorType === 'none' ? 'other' : feedback.errorType,
      grammarTopic: feedback.grammarTopic || attempt.grammarId,
      word: attempt.targetWord,
      response,
      correction: feedback.betterVersion || attempt.correctAnswer,
      exerciseType: attempt.exerciseType,
      hintUsed: attempt.hintsUsed > 0,
      at: attempt.at,
    });

  for (const attempt of progress.attempts) {
    const first = attempt.firstFeedback;
    if (first && !ACCEPTED.includes(first.verdict)) {
      record(attempt, attempt.firstResponse ?? '', first);
    }
    if (!attempt.accepted) {
      // Giving up on, or repeating, the same wrong answer adds nothing new.
      const sameAsFirst = Boolean(first) && attempt.response === (attempt.firstResponse ?? '');
      if (!sameAsFirst) record(attempt, attempt.response, attempt.feedback);
    } else if (attempt.feedback.errorType !== 'none') {
      record(attempt, attempt.response, attempt.feedback);
    }
  }

  const fromTask: ErrorRecord[] = (progress.taskFeedback?.corrections ?? []).map(
    (correction) => ({
      errorType: correction.errorType,
      grammarTopic: correction.grammarTopic,
      word: '',
      response: correction.original,
      correction: correction.corrected,
      exerciseType: 'task',
      hintUsed: false,
      at: progress.updatedAt,
    }),
  );

  return [...fromAttempts, ...fromTask];
}

export function buildHistoryEntry(
  lesson: Lesson,
  progress: LessonProgress,
  rating: LessonRating,
  completedAt: string,
  status: LessonHistoryEntry['status'] = 'completed',
): LessonHistoryEntry {
  const score = scoreAttempts(progress.attempts);
  return {
    lessonId: lesson.id,
    status,
    goalId: lesson.goal.id,
    canDo: lesson.goal.canDo,
    level: lesson.level,
    languageId: lesson.languageId,
    deckId: lesson.deckId,
    startedAt: progress.startedAt,
    completedAt,
    activeMs: progress.activeMs,
    itemsTotal: score.total,
    itemsAccepted: score.accepted,
    itemsIndependent: score.independent,
    hintsUsed: score.hintsUsed,
    skippedStages: progress.skippedStages,
    taskOverall: progress.taskFeedback?.overall ?? storyOverall(progress.attempts),
    errors: collectErrors(progress),
    rating,
    evidence: collectEvidence(lesson, progress),
    focusGrammarId: lesson.focusGrammarId ?? '',
  };
}

/**
 * The result of the closing stage when it is a story (lessons made after the
 * role-play was replaced): all questions right on one's own = achieved, at
 * least half answered correctly = partly. No story questions = skipped.
 */
export function storyOverall(attempts: Attempt[]): LessonHistoryEntry['taskOverall'] {
  const story = attempts.filter((attempt) => attempt.stage === 'task');
  if (!story.length) return 'skipped';
  if (story.every(isIndependent)) return 'achieved';
  const accepted = story.filter((attempt) => attempt.accepted).length;
  return accepted / story.length >= 0.5 ? 'partly' : 'not_yet';
}

export function attemptScore(attempt: Attempt) {
  if (isIndependent(attempt)) return 1;
  return attempt.accepted ? 0.5 : 0;
}

const TASK_SCORE = { achieved: 1, partly: 0.5, not_yet: 0 } as const;

/**
 * Turns one lesson into evidence records for the learner model. Only what was
 * actually observed is recorded: a skipped stage adds nothing, and nothing is
 * inferred about skills the lesson did not exercise.
 */
export function collectEvidence(
  lesson: Lesson,
  progress: LessonProgress,
): EvidenceItem[] {
  const directions = new Map(lesson.warmup.map((item) => [item.id, item.direction]));
  const items: EvidenceItem[] = progress.attempts.map((attempt) => {
    let knowledge: WordKnowledgeKind | '' = '';
    if (attempt.stage === 'warmup') {
      knowledge = directions.get(attempt.itemId) === 'to-learning' ? 'recall' : 'recognition';
    } else if (attempt.stage === 'practice' && attempt.targetWord) {
      knowledge = attempt.exerciseType === 'multiple_choice' ? 'recognition' : 'contextual';
    }
    return {
      skill: attempt.skill,
      grammarId: attempt.grammarId,
      word: attempt.targetWord,
      knowledge,
      exerciseType: attempt.exerciseType,
      score: attemptScore(attempt),
      at: attempt.at,
    };
  });

  const task = progress.taskFeedback;
  const content = lesson.content;
  if (task && content) {
    const at = progress.updatedAt;
    items.push({
      skill: content.task?.kind === 'writing' ? 'writing' : 'fluency',
      grammarId: '',
      word: '',
      knowledge: '',
      exerciseType: 'task',
      score: TASK_SCORE[task.overall],
      at,
    });
    // A target word the learner produced unprompted in the task is the
    // strongest evidence of active vocabulary (brief §6, "active usage").
    const learnerText = progress.chat
      .filter((turn) => turn.role === 'learner')
      .map((turn) => turn.text)
      .join(' ');
    for (const word of lesson.targetWords) {
      if (learnerText && textUsesWord(learnerText, word.term)) {
        items.push({
          skill: 'vocabulary',
          grammarId: '',
          word: word.term,
          knowledge: 'active',
          exerciseType: 'task',
          score: 1,
          at,
        });
      }
    }
  }
  return items;
}

/** Idle gaps longer than this are not counted as study time. */
export const MAX_ACTIVE_GAP_MS = 2 * 60_000;

export function addActiveTime(activeMs: number, lastTick: number, now: number) {
  const gap = now - lastTick;
  if (!Number.isFinite(gap) || gap <= 0) return activeMs;
  return activeMs + Math.min(gap, MAX_ACTIVE_GAP_MS);
}
