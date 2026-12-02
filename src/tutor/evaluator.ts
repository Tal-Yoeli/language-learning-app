import { normalizeAnswer } from '../lib/learning.ts';
import type { ErrorType, ExerciseType, Feedback, Verdict } from './types.ts';

/**
 * Local, deterministic answer checking. Answers are checked here first; only
 * free sentences that are not an exact match go to the AI evaluator. That
 * keeps most checks instant and free, and keeps working offline.
 *
 * Policy depends on the exercise: a spelling slip in a translation is a minor
 * issue, but in a conjugation exercise the ending *is* the point, so near
 * misses there are not forgiven.
 */

export type CheckableExercise = {
  type: ExerciseType | 'warmup';
  answer: string;
  alternatives: string[];
  grammarId?: string;
};

/** Sentence-level types whose valid answers can't all be listed in advance. */
export const OPEN_ENDED_TYPES: Array<CheckableExercise['type']> = [
  'translate',
  'error_correction',
  'warmup',
];

const GREEK_CHARS = /[Ͱ-Ͽἀ-῿]/;

/** Lower-cases and strips punctuation but keeps accents and other marks. */
export function lightNormalize(value: string) {
  return value
    .trim()
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function editDistance(a: string, b: string) {
  if (a === b) return 0;
  const left = Array.from(a);
  const right = Array.from(b);
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);

  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }

  return previous[right.length];
}

/** Every accepted form of the answer, including `a | b` style variants. */
export function answerCandidates(exercise: CheckableExercise) {
  const all = [exercise.answer, ...exercise.alternatives]
    .flatMap((value) => [value, ...value.split(/[|;/]/)])
    .map((value) => value.trim())
    .filter(Boolean);
  return Array.from(new Set(all));
}

function feedback(
  verdict: Verdict,
  extra: Partial<Feedback> = {},
): Feedback {
  return {
    verdict,
    whatWasGood: '',
    whatToFix: '',
    why: '',
    betterVersion: '',
    errorType: 'none',
    grammarTopic: '',
    source: 'local',
    ...extra,
  };
}

/** How many character edits still count as a typo for a given answer. */
function typoAllowance(type: CheckableExercise['type'], length: number) {
  if (type === 'conjugation') return 0;
  if (type === 'cloze') return length >= 6 ? 1 : 0;
  if (length <= 4) return 0;
  if (length <= 12) return 1;
  return Math.min(3, Math.floor(length / 12) + 1);
}

/**
 * A typo must not touch the word's ending: in an inflected language a changed
 * ending is grammar, not spelling (θέλω vs θέλει).
 */
function sameEndings(response: string, expected: string) {
  const a = response.split(' ');
  const b = expected.split(' ');
  if (a.length !== b.length) return false;
  return a.every((word, i) => word.slice(-2) === b[i].slice(-2));
}

/**
 * Returns a decided verdict, or `null` when only a meaning-aware check (the AI
 * evaluator) can tell whether a free sentence is an acceptable alternative.
 */
export function evaluateLocally(
  exercise: CheckableExercise,
  response: string,
): Feedback | null {
  if (!response.trim()) return feedback('skipped');

  const candidates = answerCandidates(exercise);
  const light = lightNormalize(response);
  const loose = normalizeAnswer(response);
  const wrongErrorType: ErrorType =
    exercise.type === 'word_order'
      ? 'word_order'
      : exercise.type === 'conjugation' || exercise.grammarId
        ? 'grammar'
        : 'vocabulary';

  if (exercise.type === 'multiple_choice' || exercise.type === 'word_order') {
    return candidates.some((candidate) => normalizeAnswer(candidate) === loose)
      ? feedback('correct')
      : feedback('incorrect', {
          errorType: wrongErrorType,
          betterVersion: exercise.answer,
        });
  }

  if (candidates.some((candidate) => lightNormalize(candidate) === light)) {
    return feedback('correct');
  }

  const accentOnly = candidates.find(
    (candidate) => normalizeAnswer(candidate) === loose,
  );
  if (accentOnly) {
    // Arabic or Hebrew vowel marks are optional in normal writing, so leaving
    // them out is not a mistake. Greek accents are part of the spelling.
    if (!GREEK_CHARS.test(accentOnly)) return feedback('correct');
    return feedback('minor_spelling', {
      errorType: 'accent',
      whatToFix: 'Check the accent marks.',
      betterVersion: accentOnly,
    });
  }

  if (OPEN_ENDED_TYPES.includes(exercise.type)) return null;

  return closestTypo(exercise, loose) ??
    feedback('incorrect', {
      errorType: wrongErrorType,
      betterVersion: exercise.answer,
    });
}

function closestTypo(exercise: CheckableExercise, loose: string) {
  for (const candidate of answerCandidates(exercise)) {
    const expected = normalizeAnswer(candidate);
    const allowance = typoAllowance(exercise.type, expected.length);
    if (
      allowance > 0 &&
      editDistance(loose, expected) <= allowance &&
      sameEndings(loose, expected)
    ) {
      return feedback('minor_spelling', {
        errorType: 'spelling',
        whatToFix: 'Small spelling slip.',
        betterVersion: candidate,
      });
    }
  }
  return null;
}

/**
 * Used when the AI evaluator is unavailable: forgive typos, otherwise mark it
 * wrong but say plainly that alternatives could not be checked, so the
 * learner knows they may override.
 */
export function evaluateOffline(
  exercise: CheckableExercise,
  response: string,
): Feedback {
  const local = evaluateLocally(exercise, response);
  if (local) return local;

  return (
    closestTypo(exercise, normalizeAnswer(response)) ??
    feedback('incorrect', {
      errorType: 'other',
      betterVersion: exercise.answer,
      why: 'Your wording could not be checked online, so only the reference answer was accepted.',
    })
  );
}

export function isAccepted(verdict: Verdict) {
  return (
    verdict === 'correct' ||
    verdict === 'correct_alternative' ||
    verdict === 'minor_spelling' ||
    verdict === 'unnatural'
  );
}

/**
 * A retry is meaningful only if at least three options remain after a miss;
 * with fewer, the second try is a coin toss and measures luck, not knowledge.
 */
export function choiceRetryAllowed(optionCount: number) {
  return optionCount - 1 >= 3;
}
