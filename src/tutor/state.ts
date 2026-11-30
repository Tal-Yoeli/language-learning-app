import type {
  CefrLevel,
  Lesson,
  LessonContent,
  LessonHistoryEntry,
  LessonProgress,
} from './types.ts';
import { CEFR_LEVELS } from './types.ts';

/**
 * The tutor's persisted document: generated lessons (so they are never paid
 * for twice), in-progress state (so a lesson resumes where it stopped), and
 * history (the evidence later phases adapt on).
 *
 * Kept apart from the flashcard library on purpose: the library document is
 * synced as a whole, and lesson data must not bloat it or tie its conflicts to
 * the cards (DEVELOPMENT_PLAN.md R4). Pure functions; storage is elsewhere.
 */

export type TutorState = {
  version: 1;
  /** Self-declared CEFR level per language id (decision D5). */
  levels: Record<string, CefrLevel>;
  /** Most recent first. */
  lessons: Lesson[];
  progress: Record<string, LessonProgress>;
  history: LessonHistoryEntry[];
};

export const MAX_STORED_LESSONS = 20;
export const MAX_HISTORY = 500;

export function createTutorState(): TutorState {
  return { version: 1, levels: {}, lessons: [], progress: {}, history: [] };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLesson(value: unknown): value is Lesson {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.deckId === 'string' &&
    isObject(value.goal) &&
    Array.isArray(value.warmup) &&
    Array.isArray(value.targetWords)
  );
}

function isProgress(value: unknown): value is LessonProgress {
  return (
    isObject(value) &&
    typeof value.lessonId === 'string' &&
    Number.isFinite(value.stageIndex) &&
    Array.isArray(value.attempts)
  );
}

/**
 * Accepts whatever was read from storage. Malformed parts are dropped, never
 * thrown on: a corrupt tutor record must not stop the app (or the flashcards)
 * from loading.
 */
export function hydrateTutorState(value: unknown): TutorState {
  const state = createTutorState();
  if (!isObject(value)) return state;

  if (isObject(value.levels)) {
    for (const [languageId, level] of Object.entries(value.levels)) {
      if (CEFR_LEVELS.includes(level as CefrLevel)) {
        state.levels[languageId] = level as CefrLevel;
      }
    }
  }

  state.lessons = (Array.isArray(value.lessons) ? value.lessons : [])
    .filter(isLesson)
    .slice(0, MAX_STORED_LESSONS);

  const lessonIds = new Set(state.lessons.map((lesson) => lesson.id));
  if (isObject(value.progress)) {
    for (const [lessonId, progress] of Object.entries(value.progress)) {
      if (lessonIds.has(lessonId) && isProgress(progress)) {
        state.progress[lessonId] = {
          ...createProgress(lessonId, new Date(0)),
          ...progress,
        };
      }
    }
  }

  state.history = (Array.isArray(value.history) ? value.history : [])
    .filter(
      (entry): entry is LessonHistoryEntry =>
        isObject(entry) &&
        typeof entry.lessonId === 'string' &&
        typeof entry.goalId === 'string',
    )
    .map((entry) => ({ ...entry, status: entry.status ?? 'completed' }))
    .slice(-MAX_HISTORY);

  return state;
}

export function createProgress(lessonId: string, now = new Date()): LessonProgress {
  const at = now.toISOString();
  return {
    lessonId,
    stageIndex: 0,
    itemIndex: 0,
    startedAt: at,
    updatedAt: at,
    activeMs: 0,
    attempts: [],
    skippedStages: [],
    warmupApplied: false,
    chat: [],
    taskFeedback: null,
    completedAt: '',
  };
}

export function isFinished(state: TutorState, lessonId: string) {
  return Boolean(state.progress[lessonId]?.completedAt);
}

/** The unfinished lesson for this deck, if any — what "Resume" opens. */
export function activeLessonFor(state: TutorState, deckId: string) {
  return (
    state.lessons.find(
      (lesson) => lesson.deckId === deckId && !isFinished(state, lesson.id),
    ) ?? null
  );
}

/**
 * Adds a lesson and prunes old finished ones. Unfinished lessons are never
 * pruned, so nothing the learner can still resume disappears.
 */
export function addLesson(state: TutorState, lesson: Lesson): TutorState {
  const lessons = [lesson, ...state.lessons.filter((item) => item.id !== lesson.id)];
  const kept: Lesson[] = [];
  for (const item of lessons) {
    if (kept.length < MAX_STORED_LESSONS || !isFinished(state, item.id)) {
      kept.push(item);
    }
  }
  const keptIds = new Set(kept.map((item) => item.id));
  const progress = Object.fromEntries(
    Object.entries(state.progress).filter(([id]) => keptIds.has(id)),
  );
  progress[lesson.id] = progress[lesson.id] ?? createProgress(lesson.id);

  return { ...state, lessons: kept, progress };
}

export function setLessonContent(
  state: TutorState,
  lessonId: string,
  content: LessonContent,
  objective: string,
): TutorState {
  return {
    ...state,
    lessons: state.lessons.map((lesson) =>
      lesson.id === lessonId
        ? { ...lesson, content, objective: objective || lesson.objective }
        : lesson,
    ),
  };
}

export function updateProgress(
  state: TutorState,
  lessonId: string,
  update: (progress: LessonProgress) => LessonProgress,
  now = new Date(),
): TutorState {
  const current = state.progress[lessonId] ?? createProgress(lessonId, now);
  return {
    ...state,
    progress: {
      ...state.progress,
      [lessonId]: { ...update(current), updatedAt: now.toISOString() },
    },
  };
}

export function recordHistory(
  state: TutorState,
  entry: LessonHistoryEntry,
): TutorState {
  const history = [
    ...state.history.filter((item) => item.lessonId !== entry.lessonId),
    entry,
  ].slice(-MAX_HISTORY);
  const progress = state.progress[entry.lessonId];

  return {
    ...state,
    history,
    progress: progress
      ? {
          ...state.progress,
          [entry.lessonId]: {
            ...progress,
            completedAt: progress.completedAt || entry.completedAt,
          },
        }
      : state.progress,
  };
}

export function setLevel(
  state: TutorState,
  languageId: string,
  level: CefrLevel,
): TutorState {
  return { ...state, levels: { ...state.levels, [languageId]: level } };
}
