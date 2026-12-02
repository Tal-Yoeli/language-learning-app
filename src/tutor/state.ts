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
  /** When each level was last set, so sync keeps the newest choice. */
  levelsUpdatedAt?: Record<string, string>;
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
  if (isObject(value.levelsUpdatedAt)) {
    state.levelsUpdatedAt = Object.fromEntries(
      Object.entries(value.levelsUpdatedAt).filter(
        ([languageId, at]) => languageId in state.levels && typeof at === 'string',
      ),
    ) as Record<string, string>;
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
  now = new Date(),
): TutorState {
  return {
    ...state,
    levels: { ...state.levels, [languageId]: level },
    levelsUpdatedAt: { ...state.levelsUpdatedAt, [languageId]: now.toISOString() },
  };
}

const time = (value: string | undefined) => Date.parse(value ?? '') || 0;

/**
 * Combines the tutor documents of two devices. Unlike the library (last write
 * wins), lessons are merged item by item, so finishing a lesson on the phone
 * and another on the laptop keeps both:
 *  - history and lessons: union by id; a completed entry beats an abandoned one;
 *  - progress: the more recently updated copy, but "completed" is never undone;
 *  - levels: the most recently set value per language.
 * Pure and symmetric up to ties, so both devices converge on the same result.
 */
export function mergeTutorStates(local: TutorState, remote: TutorState): TutorState {
  const levels: Record<string, CefrLevel> = { ...remote.levels, ...local.levels };
  const levelsUpdatedAt: Record<string, string> = {
    ...remote.levelsUpdatedAt,
    ...local.levelsUpdatedAt,
  };
  for (const languageId of Object.keys(remote.levels)) {
    const remoteAt = time(remote.levelsUpdatedAt?.[languageId]);
    const localAt = time(local.levelsUpdatedAt?.[languageId]);
    if (!(languageId in local.levels) || remoteAt > localAt) {
      levels[languageId] = remote.levels[languageId];
      if (remote.levelsUpdatedAt?.[languageId]) {
        levelsUpdatedAt[languageId] = remote.levelsUpdatedAt[languageId];
      }
    }
  }

  const history = new Map<string, LessonHistoryEntry>();
  for (const entry of [...remote.history, ...local.history]) {
    const existing = history.get(entry.lessonId);
    if (
      !existing ||
      (existing.status === 'abandoned' && entry.status === 'completed') ||
      (existing.status === entry.status && time(entry.completedAt) > time(existing.completedAt))
    ) {
      history.set(entry.lessonId, entry);
    }
  }

  const lessons = new Map<string, Lesson>();
  for (const lesson of [...remote.lessons, ...local.lessons]) {
    const existing = lessons.get(lesson.id);
    // Keep whichever copy has the generated content (a synced copy of a
    // finished lesson is stored without it).
    if (!existing || (!existing.content && lesson.content)) lessons.set(lesson.id, lesson);
  }

  const progress: Record<string, LessonProgress> = {};
  for (const id of new Set([...Object.keys(remote.progress), ...Object.keys(local.progress)])) {
    const a = local.progress[id];
    const b = remote.progress[id];
    const newer = !a ? b : !b ? a : time(b.updatedAt) > time(a.updatedAt) ? b : a;
    const completedAt = a?.completedAt || b?.completedAt || '';
    progress[id] = { ...newer, completedAt };
  }

  const finished = (id: string) =>
    Boolean(progress[id]?.completedAt) || history.has(id);
  const ordered = Array.from(lessons.values()).sort(
    (x, y) => time(y.createdAt) - time(x.createdAt),
  );
  const kept: Lesson[] = [];
  let finishedKept = 0;
  for (const lesson of ordered) {
    if (!finished(lesson.id)) kept.push(lesson);
    else if (finishedKept < MAX_STORED_LESSONS) {
      kept.push(lesson);
      finishedKept += 1;
    }
  }
  const keptIds = new Set(kept.map((lesson) => lesson.id));

  return {
    version: 1,
    levels,
    levelsUpdatedAt,
    lessons: kept,
    progress: Object.fromEntries(
      Object.entries(progress).filter(([id]) => keptIds.has(id)),
    ),
    history: Array.from(history.values())
      .sort((x, y) => time(x.completedAt) - time(y.completedAt))
      .slice(-MAX_HISTORY),
  };
}

/**
 * The copy that is uploaded: finished lessons travel without their generated
 * content and per-answer detail (history already holds the evidence), which
 * keeps the synced document small.
 */
export function syncableTutorState(state: TutorState): TutorState {
  const finished = (id: string) => Boolean(state.progress[id]?.completedAt);
  return {
    ...state,
    lessons: state.lessons.map((lesson) =>
      finished(lesson.id) ? { ...lesson, content: null } : lesson,
    ),
    progress: Object.fromEntries(
      Object.entries(state.progress).map(([id, entry]) => [
        id,
        entry.completedAt ? { ...entry, attempts: [], chat: [] } : entry,
      ]),
    ),
  };
}
