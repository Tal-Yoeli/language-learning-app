import { invokeFunction } from '../lib/aiFunctions';
import type {
  ChatTurn,
  ErrorType,
  Exercise,
  Feedback,
  Lesson,
  TaskFeedback,
  Verdict,
} from './types';

/**
 * Client side of the three tutor Edge Functions. Responses are coerced here so
 * the UI never sees a value outside the expected categories.
 */

const VERDICTS: Verdict[] = [
  'correct',
  'correct_alternative',
  'minor_spelling',
  'unnatural',
  'grammar_error',
  'wrong_word',
  'incorrect',
];
const ERROR_TYPES: ErrorType[] = [
  'none',
  'spelling',
  'accent',
  'grammar',
  'vocabulary',
  'word_order',
  'meaning',
  'other',
];

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export async function generateLessonContent(lesson: Lesson) {
  const data = await invokeFunction<{ lesson: unknown }>(
    'generate-lesson',
    {
      learningLanguage: lesson.languageName,
      motherTongue: lesson.motherTongue,
      level: lesson.level,
      goal: lesson.goal,
      targetWords: lesson.targetWords.map(({ term, translation, role }) => ({
        term,
        translation,
        role,
      })),
      knownTerms: lesson.knownTerms ?? [],
      exerciseCount: lesson.exerciseCount ?? 8,
      // Adaptive brief from the learner model (Phase 2). Older deployments
      // of the function ignore these fields.
      support: lesson.support ?? 'standard',
      focusGrammarId: lesson.focusGrammarId ?? '',
      recycleErrors: lesson.recycleErrors ?? [],
    },
    'Lesson generation',
    125_000,
  );
  return data?.lesson ?? null;
}

export async function evaluateAnswerOnline({
  lesson,
  exercise,
  response,
}: {
  lesson: Lesson;
  exercise: Pick<Exercise, 'type' | 'instruction' | 'prompt' | 'answer' | 'alternatives'>;
  response: string;
}): Promise<Feedback> {
  const data = await invokeFunction<Record<string, unknown>>(
    'evaluate-answer',
    {
      exerciseType: exercise.type,
      instruction: exercise.instruction,
      prompt: exercise.prompt,
      response,
      referenceAnswer: exercise.answer,
      alternatives: exercise.alternatives,
      learningLanguage: lesson.languageName,
      motherTongue: lesson.motherTongue,
      grammarFocus: lesson.content?.focus.title ?? '',
    },
    'Answer check',
    35_000,
  );
  const verdict = text(data?.verdict) as Verdict;
  const errorType = text(data?.errorType) as ErrorType;
  if (!VERDICTS.includes(verdict)) throw new Error('No answer verdict returned.');

  return {
    verdict,
    whatWasGood: text(data?.whatWasGood),
    whatToFix: text(data?.whatToFix),
    why: text(data?.why),
    betterVersion: text(data?.betterVersion),
    errorType: ERROR_TYPES.includes(errorType) ? errorType : 'other',
    grammarTopic: text(data?.grammarTopic),
    nudge: text(data?.nudge),
    source: 'ai',
  };
}

/** Only lessons saved before stories replaced the role-play have a task. */
function taskContext(lesson: Lesson, chat: ChatTurn[]) {
  const task = lesson.content?.task;
  if (!task) throw new Error('This lesson has no conversation task.');
  return {
    learningLanguage: lesson.languageName,
    motherTongue: lesson.motherTongue,
    level: lesson.level,
    taskKind: task.kind,
    scenario: lesson.goal.scenario,
    instructions: task.instructions,
    aiRole: task.aiRole,
    grammar: lesson.goal.grammar.map((point) => point.label),
    targetWords: lesson.targetWords.map((word) => word.term),
    successCriteria: task.successCriteria,
    transcript: chat.map(({ role, text: message }) => ({ role, text: message })),
  };
}

export async function nextTutorTurn(lesson: Lesson, chat: ChatTurn[]) {
  const data = await invokeFunction<Record<string, unknown>>(
    'tutor-turn',
    { mode: 'turn', ...taskContext(lesson, chat) },
    'Tutor reply',
    60_000,
  );
  const reply = text(data?.reply);
  if (!reply) throw new Error('The tutor did not reply.');
  return {
    turn: {
      role: 'tutor',
      text: reply,
      translation: text(data?.replyTranslation),
      correction: text(data?.correction),
    } satisfies ChatTurn,
    done: data?.done === true,
  };
}

export async function getTaskFeedback(
  lesson: Lesson,
  chat: ChatTurn[],
): Promise<TaskFeedback> {
  const data = await invokeFunction<Record<string, unknown>>(
    'tutor-turn',
    { mode: 'feedback', ...taskContext(lesson, chat) },
    'Task feedback',
    80_000,
  );
  const overall = text(data?.overall);
  const criteria = lesson.content?.task?.successCriteria ?? [];
  const met = Array.isArray(data?.criteriaMet) ? data.criteriaMet : [];

  return {
    overall:
      overall === 'achieved' || overall === 'partly' ? overall : 'not_yet',
    summary: text(data?.summary),
    usedWell: (Array.isArray(data?.usedWell) ? data.usedWell : [])
      .map(text)
      .filter(Boolean)
      .slice(0, 4),
    corrections: (Array.isArray(data?.corrections) ? data.corrections : [])
      .map((item) => {
        const correction = (item ?? {}) as Record<string, unknown>;
        const errorType = text(correction.errorType) as ErrorType;
        return {
          original: text(correction.original),
          corrected: text(correction.corrected),
          explanation: text(correction.explanation),
          errorType: ERROR_TYPES.includes(errorType) ? errorType : 'other',
          grammarTopic: text(correction.grammarTopic),
        };
      })
      .filter((correction) => correction.corrected)
      .slice(0, 4),
    criteriaMet: criteria.map((_, index) => met[index] === true),
  };
}
