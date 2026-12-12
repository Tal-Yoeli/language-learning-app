/**
 * Data shapes for the guided-lesson engine ("tutor").
 *
 * Everything here is plain JSON so lessons, progress and history can be stored
 * in AsyncStorage today and synced as a document later (Phase 2) without a
 * second shape. Nothing is specific to one language: language-dependent
 * content lives in curriculum data files.
 */

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export const CEFR_LEVELS: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/** Paul Nation's four strands; used to balance the curriculum over time. */
export type Strand = 'input' | 'output' | 'language' | 'fluency';

export type Skill =
  | 'reading'
  | 'listening'
  | 'speaking'
  | 'writing'
  | 'grammar'
  | 'vocabulary'
  | 'fluency';

export type StageId =
  | 'warmup'
  | 'input'
  | 'focus'
  | 'practice'
  | 'task'
  | 'summary';

export const STAGES: Array<{
  id: StageId;
  label: string;
  minutes: number;
  strand: Strand;
}> = [
  { id: 'warmup', label: 'Warm-up', minutes: 2, strand: 'fluency' },
  { id: 'input', label: 'Read', minutes: 3, strand: 'input' },
  { id: 'focus', label: 'Focus', minutes: 4, strand: 'language' },
  { id: 'practice', label: 'Practice', minutes: 4, strand: 'language' },
  // The id stays 'task' so lessons saved mid-way keep their place; the stage
  // is now a story to listen to and read (meaning-focused input).
  { id: 'task', label: 'Story', minutes: 5, strand: 'input' },
  { id: 'summary', label: 'Summary', minutes: 2, strand: 'fluency' },
];

export type GrammarPoint = { id: string; label: string };

/** A communicative "can-do" goal from the curriculum. */
export type CurriculumGoal = {
  id: string;
  level: CefrLevel;
  /** Learner-facing statement, e.g. "Order food and drinks in a café". */
  canDo: string;
  topic: string;
  grammar: GrammarPoint[];
  taskKind: 'roleplay' | 'writing';
  /** Situation for the real-life task. */
  scenario: string;
};

export type WordRole = 'familiar' | 'weak' | 'new';

export type TargetWord = {
  cardId: string;
  term: string;
  translation: string;
  role: WordRole;
};

/** What the planner decided; the generator only fills in content. */
export type LessonPlan = {
  goal: CurriculumGoal;
  level: CefrLevel;
  targetWords: TargetWord[];
  /** Other deck words the generated text may freely use. */
  knownTerms: string[];
  warmupCardIds: string[];
  exerciseCount: number;
  support: Support;
  focusGrammarId: string;
  recycleErrors: Array<{ wrong: string; correct: string }>;
  reasons: string[];
};

export type WarmupItem = {
  id: string;
  cardId: string;
  prompt: string;
  answer: string;
  direction: 'to-native' | 'to-learning';
};

export type ExerciseType =
  | 'multiple_choice'
  | 'cloze'
  | 'word_order'
  | 'translate'
  | 'error_correction'
  | 'conjugation';

export const EXERCISE_TYPES: ExerciseType[] = [
  'multiple_choice',
  'cloze',
  'word_order',
  'translate',
  'error_correction',
  'conjugation',
];

/**
 * One exercise. Deliberately flat (every field always present, unused ones
 * empty) so the same object works as a strict JSON schema and as app state.
 *
 * - multiple_choice: `prompt` + `options`; `answer` is one of the options.
 * - cloze / conjugation: `prompt` holds a sentence with `___`; `answer` fills it.
 * - word_order: `options` are the shuffled tokens; `answer` is the sentence.
 * - translate: `prompt` in the mother tongue; `answer` in the target language.
 * - error_correction: `prompt` is a wrong sentence; `answer` the corrected one.
 */
export type Exercise = {
  id: string;
  type: ExerciseType;
  instruction: string;
  prompt: string;
  options: string[];
  answer: string;
  alternatives: string[];
  /** Mother-tongue meaning of the sentence, shown after answering. */
  translation: string;
  hint: string;
  explanation: string;
  grammarId: string;
  targetWord: string;
};

export type DialogueLine = {
  speaker: string;
  text: string;
  translation: string;
  /** Story lines only: this sentence starts a new paragraph. */
  paragraph?: boolean;
};

export type GlossEntry = {
  form: string;
  lemma: string;
  translation: string;
  note: string;
};

export type LessonInput = {
  kind: 'dialogue' | 'story' | 'text';
  title: string;
  lines: DialogueLine[];
  glossary: GlossEntry[];
  questions: Exercise[];
};

export type LessonFocus = {
  grammarId: string;
  title: string;
  /** Short explanation in the learner's mother tongue. */
  explanation: string;
  examples: Array<{ text: string; translation: string }>;
};

export type LessonTask = {
  kind: 'roleplay' | 'writing';
  instructions: string;
  aiRole: string;
  opener: string;
  openerTranslation: string;
  successCriteria: string[];
};

export type NewWord = {
  term: string;
  translation: string;
  example: string;
  exampleTranslation: string;
};

export type Lesson = {
  id: string;
  version: 1;
  createdAt: string;
  languageId: string;
  languageName: string;
  motherTongue: string;
  deckId: string;
  level: CefrLevel;
  goal: CurriculumGoal;
  /** "By the end of this lesson you will be able to…", in the mother tongue. */
  objective: string;
  targetWords: TargetWord[];
  /** Deck words the generator may use freely; kept so a retry can regenerate. */
  knownTerms: string[];
  exerciseCount: number;
  warmup: WarmupItem[];
  /** Null until the generated content has arrived. */
  content: LessonContent | null;
  /**
   * Adaptive brief (Phase 2). Optional so lessons saved before it still load.
   * `support` comes from the difficulty controller; `focusGrammarId` is set
   * when the lesson revisits a weak topic; `recycleErrors` are recent
   * mistakes the generator should give another chance at.
   */
  support?: Support;
  focusGrammarId?: string;
  recycleErrors?: Array<{ wrong: string; correct: string }>;
  /** Plain-language reasons the planner chose this lesson, shown to the learner. */
  reasons?: string[];
};

/** How much scaffolding a lesson gives; decided per learner, never by the AI. */
export type Support = 'more' | 'standard' | 'stretch';

export type LessonContent = {
  input: LessonInput;
  focus: LessonFocus;
  practice: Exercise[];
  /**
   * Legacy closing stage (AI role-play or writing task). Lessons generated
   * before stories have it; new lessons have `story` instead.
   */
  task?: LessonTask;
  /** Closing stage: a short story to listen to, read and answer questions on. */
  story?: LessonInput;
  newWords: NewWord[];
  /** Share of target words that appear in the reading text (0..1). */
  targetCoverage: number;
};

/**
 * How an answer was judged. Kept as categories rather than a boolean so later
 * phases can tell a typo from a grammar error from a wrong word.
 */
export type Verdict =
  | 'correct'
  | 'correct_alternative'
  | 'minor_spelling'
  | 'unnatural'
  | 'grammar_error'
  | 'wrong_word'
  | 'incorrect'
  | 'skipped';

export const ACCEPTED_VERDICTS: Verdict[] = [
  'correct',
  'correct_alternative',
  'minor_spelling',
  'unnatural',
];

export type ErrorType =
  | 'none'
  | 'spelling'
  | 'accent'
  | 'grammar'
  | 'vocabulary'
  | 'word_order'
  | 'meaning'
  | 'other';

export type Feedback = {
  verdict: Verdict;
  whatWasGood: string;
  whatToFix: string;
  why: string;
  betterVersion: string;
  errorType: ErrorType;
  grammarTopic: string;
  /**
   * Shown on a second try instead of the full correction: where to look,
   * without the corrected words. Optional because older records lack it.
   */
  nudge?: string;
  /** Where the verdict came from, for later trust/accuracy analysis. */
  source: 'local' | 'ai' | 'learner_override';
};

export type Attempt = {
  itemId: string;
  stage: StageId;
  exerciseType: ExerciseType | 'warmup';
  skill: Skill;
  strand: Strand;
  response: string;
  /** Final judgement after retries. */
  accepted: boolean;
  feedback: Feedback;
  tries: number;
  hintsUsed: number;
  revealed: boolean;
  cardId: string;
  grammarId: string;
  targetWord: string;
  correctAnswer: string;
  at: string;
  /**
   * The first wrong answer when the item took a retry. Without it, a mistake
   * fixed on the second try would leave no trace in error tracking.
   */
  firstResponse?: string;
  firstFeedback?: Feedback | null;
};

export type ChatTurn = {
  role: 'tutor' | 'learner';
  text: string;
  translation: string;
  correction: string;
  /** The tutor's closing line; persisted so a resumed role-play stays closed. */
  closing?: boolean;
};

export type TaskCorrection = {
  original: string;
  corrected: string;
  explanation: string;
  errorType: ErrorType;
  grammarTopic: string;
};

export type TaskFeedback = {
  overall: 'achieved' | 'partly' | 'not_yet';
  summary: string;
  usedWell: string[];
  corrections: TaskCorrection[];
  criteriaMet: boolean[];
};

export type LessonRating = {
  difficulty: 'too_easy' | 'just_right' | 'too_hard' | '';
  enjoyment: 'low' | 'ok' | 'high' | '';
};

export type LessonProgress = {
  lessonId: string;
  stageIndex: number;
  /** Position inside the current stage (exercise/question index). */
  itemIndex: number;
  startedAt: string;
  updatedAt: string;
  /** Time actually spent, with long idle gaps excluded. */
  activeMs: number;
  attempts: Attempt[];
  skippedStages: StageId[];
  warmupApplied: boolean;
  chat: ChatTurn[];
  taskFeedback: TaskFeedback | null;
  completedAt: string;
  /**
   * Whether the story's text was shown before its questions. Questions
   * answered by ear count as listening, otherwise as reading.
   */
  storyTextShown?: boolean;
};

/** Persistent record of a finished lesson; the basis for later adaptivity. */
export type LessonHistoryEntry = {
  lessonId: string;
  /** Abandoned lessons are kept too: completion rate is a metric (brief §14). */
  status: 'completed' | 'abandoned';
  goalId: string;
  canDo: string;
  level: CefrLevel;
  languageId: string;
  deckId: string;
  startedAt: string;
  completedAt: string;
  activeMs: number;
  itemsTotal: number;
  itemsAccepted: number;
  /** Accepted on the first try without hints. */
  itemsIndependent: number;
  hintsUsed: number;
  skippedStages: StageId[];
  taskOverall: TaskFeedback['overall'] | 'skipped';
  errors: ErrorRecord[];
  rating: LessonRating;
  /**
   * One record per answered item, the raw material of the learner model.
   * Optional: entries saved before Phase 2 have none and simply add no
   * evidence (they are never back-filled with guesses).
   */
  evidence?: EvidenceItem[];
  /** Set when the lesson deliberately revisited a weak grammar topic. */
  focusGrammarId?: string;
};

/** Which kind of word knowledge an answer demonstrates (brief §6). */
export type WordKnowledgeKind =
  | 'recognition'
  | 'recall'
  | 'contextual'
  | 'active'
  | 'listening';

export type EvidenceItem = {
  skill: Skill;
  grammarId: string;
  /** Target-language word practised, or ''. */
  word: string;
  knowledge: WordKnowledgeKind | '';
  exerciseType: Attempt['exerciseType'] | 'task';
  /** 1 = right on its own, 0.5 = right with help (retry, hint), 0 = not right. */
  score: number;
  at: string;
};

export type ErrorRecord = {
  errorType: ErrorType;
  grammarTopic: string;
  word: string;
  response: string;
  correction: string;
  exerciseType: Attempt['exerciseType'] | 'task';
  hintUsed: boolean;
  at: string;
};
