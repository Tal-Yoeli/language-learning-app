import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addActiveTime,
  storyOverall,
  buildHistoryEntry,
  collectErrors,
  MAX_ACTIVE_GAP_MS,
  recommendNext,
  scoreAttempts,
  warmupGrades,
} from '../src/tutor/assessment.ts';
import { curriculumFor, goalsForLevel } from '../src/tutor/curriculum.ts';
import { applyKey, layoutForLanguage, mapPhysicalKey, physicalKeyMap, type KeyboardState } from '../src/tutor/keyboard.ts';
import {
  answeredInWrongScript,
  arrangeOptions,
  localeForLanguage,
  looksLikeLanguage,
  revealsAnswer,
  seededShuffle,
} from '../src/tutor/language.ts';
import {
  choiceRetryAllowed,
  editDistance,
  evaluateLocally,
  evaluateOffline,
  isAccepted,
} from '../src/tutor/evaluator.ts';
import {
  buildWarmup,
  chooseGoal,
  createLesson,
  planLesson,
  selectTargetWords,
  selectWarmupCards,
  wordRole,
} from '../src/tutor/planner.ts';
import {
  activeLessonFor,
  addLesson,
  createProgress,
  createTutorState,
  hydrateTutorState,
  MAX_STORED_LESSONS,
  recordHistory,
  setLessonContent,
  updateProgress,
} from '../src/tutor/state.ts';
import {
  clozeOptions,
  isRealisticMistake,
  scrambleTokens,
  targetCoverage,
  validateExercise,
  validateLessonContent,
} from '../src/tutor/validator.ts';

const NOW = new Date('2026-11-30T10:00:00.000Z');
const PAST = new Date(0).toISOString();
const FUTURE = new Date('2027-06-01T00:00:00.000Z').toISOString();

function card(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    term: `term-${id}`,
    translation: `translation-${id}`,
    known: 0,
    missed: 0,
    streak: 0,
    ease: 2.5,
    nextReviewAt: PAST,
    ...overrides,
  };
}

const strong = (id: string) =>
  card(id, { known: 6, missed: 0, streak: 4, ease: 2.6, nextReviewAt: FUTURE });
const weak = (id: string, missed = 4) =>
  card(id, { known: 1, missed, streak: 0, ease: 1.4 });
const fresh = (id: string) => card(id);

function sequence(values: number[]) {
  let index = 0;
  return () => values[index++ % values.length];
}

// ---------------------------------------------------------------- planner

test('word roles follow the existing card strength rules', () => {
  assert.equal(wordRole(fresh('a')), 'new');
  assert.equal(wordRole(weak('b')), 'weak');
  assert.equal(wordRole(strong('c')), 'familiar');
});

test('target words follow the 70/20/10 mix when every pool is available', () => {
  const cards = [
    ...Array.from({ length: 12 }, (_, i) => strong(`s${i}`)),
    ...Array.from({ length: 5 }, (_, i) => weak(`w${i}`)),
    ...Array.from({ length: 5 }, (_, i) => fresh(`n${i}`)),
  ];
  const words = selectTargetWords(cards, { now: NOW, random: sequence([0.3, 0.7]) });
  const count = (role: string) => words.filter((w) => w.role === role).length;

  assert.equal(words.length, 10);
  assert.equal(count('familiar'), 7);
  assert.equal(count('weak'), 2);
  assert.equal(count('new'), 1);
  assert.equal(new Set(words.map((w) => w.cardId)).size, 10, 'no duplicates');
});

test('weak target words are the weakest ones', () => {
  const cards = [
    ...Array.from({ length: 10 }, (_, i) => strong(`s${i}`)),
    weak('mild', 2),
    weak('worst', 9),
    weak('bad', 6),
  ];
  const words = selectTargetWords(cards, { now: NOW, random: () => 0 });
  const weakIds = words.filter((w) => w.role === 'weak').map((w) => w.cardId);
  // The weak quota is two; with no new cards the spare slot also goes to
  // reinforcement, so all three appear, weakest first.
  assert.deepEqual(weakIds, ['worst', 'bad', 'mild']);
});

test('a brand-new deck still gets a full set of target words', () => {
  const cards = Array.from({ length: 6 }, (_, i) => fresh(`n${i}`));
  const words = selectTargetWords(cards, { now: NOW, random: () => 0.5 });
  assert.equal(words.length, 6);
  assert.ok(words.every((w) => w.role === 'new'));
});

test('an empty deck yields no target words instead of throwing', () => {
  assert.deepEqual(selectTargetWords([], { now: NOW }), []);
});

test('warm-up prefers weak target words and never exceeds five items', () => {
  const cards = [
    ...Array.from({ length: 8 }, (_, i) => strong(`s${i}`)),
    weak('w1'),
    weak('w2'),
  ];
  const targets = selectTargetWords(cards, { now: NOW, random: () => 0.1 });
  const warmup = selectWarmupCards(cards, targets, { now: NOW });
  assert.ok(warmup.length <= 5);
  assert.deepEqual(
    warmup.slice(0, 2).map((c) => c.id).sort(),
    ['w1', 'w2'],
  );
});

test('warm-up alternates recognition and recall', () => {
  const items = buildWarmup([strong('a'), strong('b'), strong('c')]);
  assert.deepEqual(
    items.map((item) => item.direction),
    ['to-native', 'to-learning', 'to-native'],
  );
  assert.equal(items[1].prompt, 'translation-b');
  assert.equal(items[1].answer, 'term-b');
});

test('goal choice moves to the next undone goal and ignores abandoned ones', () => {
  const goals = curriculumFor('Greek');
  const level = 'A1';
  const first = chooseGoal(goals, level, []);
  assert.equal(first.level, 'A1');

  const afterFirst = chooseGoal(goals, level, [
    { goalId: first.id, completedAt: NOW.toISOString(), status: 'completed' },
  ]);
  assert.notEqual(afterFirst.id, first.id);

  const abandoned = chooseGoal(goals, level, [
    { goalId: first.id, completedAt: NOW.toISOString(), status: 'abandoned' },
  ]);
  assert.equal(abandoned.id, first.id);
});

test('goals never exceed the learner level, and unknown languages use the generic curriculum', () => {
  const greek = goalsForLevel(curriculumFor('Greek'), 'A1');
  assert.ok(greek.every((goal) => goal.level === 'A1'));
  const a2 = goalsForLevel(curriculumFor('Greek'), 'A2');
  assert.equal(a2[0].level, 'A2', 'own level first');
  assert.ok(a2.some((goal) => goal.level === 'A1'), 'easier goals kept as review');
  assert.ok(curriculumFor('Portuguese')[0].id.startsWith('gen-'));
  // Nothing at C2 yet: fall back to the highest available level.
  assert.ok(goalsForLevel(curriculumFor('Greek'), 'C2').length > 0);
});

test('planLesson honours an explicitly chosen goal and builds a lesson without content', () => {
  const cards = Array.from({ length: 8 }, (_, i) => strong(`s${i}`));
  const plan = planLesson({
    cards,
    languageName: 'Greek',
    level: 'A2',
    history: [],
    goalId: 'el-a2-weekend',
    now: NOW,
    random: () => 0.4,
  });
  assert.equal(plan.goal.id, 'el-a2-weekend');

  const lesson = createLesson({
    plan,
    cards,
    id: 'lesson-1',
    languageId: 'language-greek',
    languageName: 'Greek',
    motherTongue: 'Hebrew',
    deckId: 'deck-1',
    now: NOW,
  });
  assert.equal(lesson.content, null);
  assert.equal(lesson.objective, plan.goal.canDo);
  assert.ok(lesson.warmup.length > 0);
});

// -------------------------------------------------------------- validator

const exercise = (overrides: Record<string, unknown>) => ({
  type: 'translate',
  instruction: 'Translate',
  prompt: 'אני רוצה מים',
  options: [],
  answer: 'Θέλω νερό',
  alternatives: [],
  translation: '',
  hint: '',
  explanation: '',
  grammarId: '',
  targetWord: '',
  ...overrides,
});

test('multiple choice must contain its answer among 2–5 distinct options', () => {
  const ok = validateExercise(
    exercise({ type: 'multiple_choice', prompt: 'Q', options: ['α', 'β', 'γ'], answer: 'β' }),
    'x',
  );
  assert.equal(typeof ok, 'object');

  assert.equal(
    typeof validateExercise(
      exercise({ type: 'multiple_choice', prompt: 'Q', options: ['α', 'γ'], answer: 'β' }),
      'x',
    ),
    'string',
  );
  // Duplicate options collapse; one remaining option is not a choice.
  assert.equal(
    typeof validateExercise(
      exercise({ type: 'multiple_choice', prompt: 'Q', options: ['α', 'α!'], answer: 'α' }),
      'x',
    ),
    'string',
  );
});

test('cloze needs exactly one blank and normalises underscore runs', () => {
  const ok = validateExercise(
    exercise({ type: 'cloze', prompt: 'Θέλω _____ νερό', answer: 'ένα' }),
    'x',
  );
  assert.ok(typeof ok === 'object' && ok.prompt === 'Θέλω ___ νερό');
  assert.equal(
    typeof validateExercise(exercise({ type: 'cloze', prompt: 'Θέλω νερό', answer: 'ένα' }), 'x'),
    'string',
  );
  assert.equal(
    typeof validateExercise(
      exercise({ type: 'cloze', prompt: '___ θέλω ___', answer: 'ένα' }),
      'x',
    ),
    'string',
  );
});

test('word order tiles must match the answer and never arrive pre-solved', () => {
  const solved = validateExercise(
    exercise({ type: 'word_order', options: ['Θέλω', 'ένα', 'καφέ'], answer: 'Θέλω ένα καφέ' }),
    'x',
  );
  assert.ok(typeof solved === 'object');
  assert.notEqual(solved.options.join(' '), 'Θέλω ένα καφέ');

  const derived = validateExercise(
    exercise({ type: 'word_order', options: [], answer: 'Θέλω ένα καφέ' }),
    'x',
  );
  assert.ok(typeof derived === 'object' && derived.options.length === 3);

  assert.equal(
    typeof validateExercise(
      exercise({ type: 'word_order', options: ['Θέλω', 'τσάι'], answer: 'Θέλω ένα καφέ' }),
      'x',
    ),
    'string',
  );
});

test('scrambleTokens changes the order of any multi-token sentence', () => {
  assert.notDeepEqual(scrambleTokens(['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.notDeepEqual(scrambleTokens(['a', 'b']), ['a', 'b']);
});

test('error correction rejects a "wrong" sentence identical to its fix', () => {
  assert.equal(
    typeof validateExercise(
      exercise({ type: 'error_correction', prompt: 'Θέλω νερό.', answer: 'θέλω νερό' }),
      'x',
    ),
    'string',
  );
});

test('target coverage matches inflected single words but whole phrases only', () => {
  const targets = [
    { cardId: '1', term: 'νερό', translation: '', role: 'familiar' as const },
    { cardId: '2', term: 'καλημέρα', translation: '', role: 'familiar' as const },
    { cardId: '3', term: 'τι κάνεις', translation: '', role: 'familiar' as const },
    { cardId: '4', term: 'σπίτι', translation: '', role: 'familiar' as const },
  ];
  const text = 'Καλημέρα! Ένα ποτήρι νερού, παρακαλώ. Τι κάνεις;';
  assert.equal(targetCoverage(text, targets), 0.75);
  assert.equal(targetCoverage('anything', []), 1);
});

function rawLesson(overrides: Record<string, unknown> = {}) {
  return {
    objective: 'בסוף השיעור תוכל להזמין קפה',
    input: {
      kind: 'dialogue',
      title: 'Στο καφέ',
      lines: [
        { speaker: 'Σερβιτόρος', text: 'Καλημέρα! Τι θα πάρετε;', translation: 'בוקר טוב! מה תיקחו?' },
        { speaker: 'Νίκος', text: 'Θα ήθελα έναν καφέ και νερό.', translation: 'הייתי רוצה קפה ומים.' },
      ],
      glossary: [
        { form: 'καφέ', lemma: 'καφές', translation: 'קפה', note: '' },
        { form: 'ψωμί', lemma: 'ψωμί', translation: 'לחם', note: 'not in the text' },
      ],
      questions: [
        { prompt: 'Τι θέλει ο Νίκος;', options: ['καφέ', 'τσάι'], answer: 'καφέ', explanation: '' },
      ],
    },
    focus: {
      grammarId: 'el-thelo',
      title: 'θα ήθελα',
      explanation: 'צורה מנומסת לבקשה',
      examples: [{ text: 'Θα ήθελα νερό.', translation: 'הייתי רוצה מים.' }],
    },
    practice: [
      exercise({ type: 'translate' }),
      exercise({ type: 'cloze', prompt: 'Θα ___ έναν καφέ.', answer: 'ήθελα' }),
      exercise({ type: 'word_order', options: ['Θα', 'ήθελα', 'νερό'], answer: 'Θα ήθελα νερό' }),
      exercise({ type: 'multiple_choice', prompt: 'Q', options: ['α'], answer: 'α' }),
    ],
    task: {
      kind: 'roleplay',
      instructions: 'Order at the café',
      aiRole: 'Waiter',
      opener: 'Καλημέρα!',
      openerTranslation: 'בוקר טוב!',
      successCriteria: ['Order a drink'],
    },
    newWords: [{ term: 'ψωμί', translation: 'לחם', example: '', exampleTranslation: '' }],
    ...overrides,
  };
}

test('a good generated lesson validates, dropping only the broken parts', () => {
  const targets = [{ cardId: '1', term: 'νερό', translation: 'מים', role: 'familiar' as const }];
  const result = validateLessonContent(rawLesson(), targets);
  assert.ok(result.content);
  assert.equal(result.content.practice.length, 3, 'one-option MCQ dropped');
  assert.equal(result.content.input.glossary.length, 1, 'gloss for absent word dropped');
  assert.equal(result.content.targetCoverage, 1);
  assert.ok(result.issues.some((issue) => issue.includes('dropped')));
  assert.equal(result.objective, 'בסוף השיעור תוכל להזמין קפה');
});

test('a lesson with too little usable content is rejected, never shown half-broken', () => {
  assert.equal(validateLessonContent(rawLesson({ practice: [] }), []).content, null);
  assert.equal(validateLessonContent(rawLesson({ task: {} }), []).content, null);
  assert.equal(validateLessonContent(null, []).content, null);
  assert.equal(validateLessonContent('not json', []).content, null);
});

// -------------------------------------------------------------- evaluator

const check = (overrides: Record<string, unknown>) => ({
  type: 'translate' as const,
  answer: 'Θέλω νερό',
  alternatives: [],
  grammarId: '',
  ...overrides,
});

test('exact answers are correct regardless of case and punctuation', () => {
  assert.equal(evaluateLocally(check({}), 'θέλω νερό!')?.verdict, 'correct');
});

test('a missing Greek accent is a minor spelling issue, still accepted', () => {
  const result = evaluateLocally(check({}), 'Θελω νερο');
  assert.equal(result?.verdict, 'minor_spelling');
  assert.equal(result?.errorType, 'accent');
  assert.ok(isAccepted(result!.verdict));
});

test('omitted Arabic vowel marks are not treated as a mistake', () => {
  const result = evaluateLocally(
    check({ answer: 'مَرْحَبًا', type: 'cloze' }),
    'مرحبا',
  );
  assert.equal(result?.verdict, 'correct');
});

test('open-ended sentences that differ are left to the meaning check', () => {
  assert.equal(evaluateLocally(check({}), 'Θα ήθελα λίγο νερό'), null);
});

test('conjugation never forgives a changed ending', () => {
  const result = evaluateLocally(
    check({ type: 'conjugation', answer: 'θέλει', grammarId: 'el-present' }),
    'θέλω',
  );
  assert.equal(result?.verdict, 'incorrect');
  assert.equal(result?.errorType, 'grammar');
});

test('cloze forgives a one-letter slip inside a long word but not in its ending', () => {
  assert.equal(
    evaluateLocally(check({ type: 'cloze', answer: 'παρακαλώ' }), 'παρκαλώ')?.verdict,
    'minor_spelling',
  );
  assert.equal(
    evaluateLocally(check({ type: 'cloze', answer: 'καλημέρα' }), 'καλημέρες')?.verdict,
    'incorrect',
  );
});

test('multiple choice and word order are decided locally', () => {
  const mc = check({ type: 'multiple_choice', answer: 'καφέ' });
  assert.equal(evaluateLocally(mc, 'καφέ')?.verdict, 'correct');
  assert.equal(evaluateLocally(mc, 'τσάι')?.verdict, 'incorrect');
  const order = check({ type: 'word_order', answer: 'Θα ήθελα νερό' });
  assert.equal(evaluateLocally(order, 'νερό Θα ήθελα')?.errorType, 'word_order');
});

test('empty answers are recorded as skipped', () => {
  assert.equal(evaluateLocally(check({}), '   ')?.verdict, 'skipped');
});

test('offline evaluation forgives typos and explains why alternatives were not accepted', () => {
  assert.equal(evaluateOffline(check({}), 'Θέλω νρό')?.verdict, 'minor_spelling');
  // A slip that changes a word ending is not forgiven: it may be grammar.
  assert.equal(evaluateOffline(check({}), 'Θέλω νεό')?.verdict, 'incorrect');
  const wrong = evaluateOffline(check({}), 'Θα ήθελα λίγο νερό');
  assert.equal(wrong.verdict, 'incorrect');
  assert.ok(wrong.why.length > 0);
});

test('edit distance counts characters, not UTF-16 units', () => {
  assert.equal(editDistance('νερό', 'νερό'), 0);
  assert.equal(editDistance('νερό', 'νερά'), 1);
  assert.equal(editDistance('', 'abc'), 3);
});

// ------------------------------------------------------------- assessment

function attempt(overrides: Record<string, unknown> = {}) {
  return {
    itemId: 'i',
    stage: 'practice',
    exerciseType: 'translate',
    skill: 'writing',
    strand: 'language',
    response: 'x',
    accepted: true,
    feedback: {
      verdict: 'correct',
      whatWasGood: '',
      whatToFix: '',
      why: '',
      betterVersion: '',
      errorType: 'none',
      grammarTopic: '',
      source: 'local',
    },
    tries: 1,
    hintsUsed: 0,
    revealed: false,
    cardId: '',
    grammarId: '',
    targetWord: '',
    correctAnswer: 'x',
    at: NOW.toISOString(),
    ...overrides,
  } as Parameters<typeof scoreAttempts>[0][number];
}

test('recommendations follow the brief thresholds on independent success', () => {
  const run = (independent: number, total: number) =>
    recommendNext(
      scoreAttempts([
        ...Array.from({ length: independent }, () => attempt()),
        ...Array.from({ length: total - independent }, () => attempt({ tries: 2 })),
      ]),
    );
  assert.equal(run(10, 10), 'raise');
  assert.equal(run(8, 10), 'keep');
  assert.equal(run(7, 10), 'reinforce');
  assert.equal(run(5, 10), 'ease');
  assert.equal(run(3, 3), 'not_enough_data', 'one tiny lesson is not evidence');
});

test('hints and retries count as accepted but not independent', () => {
  const score = scoreAttempts([
    attempt(),
    attempt({ hintsUsed: 1 }),
    attempt({ tries: 2 }),
    attempt({ accepted: false, revealed: true }),
  ]);
  assert.equal(score.accepted, 3);
  assert.equal(score.independent, 1);
  assert.equal(score.hintsUsed, 1);
});

test('only warm-up answers produce flashcard grades, worst evidence wins', () => {
  const grades = warmupGrades([
    attempt({ stage: 'warmup', cardId: 'a' }),
    attempt({ stage: 'warmup', cardId: 'b', hintsUsed: 1 }),
    attempt({ stage: 'warmup', cardId: 'c', accepted: false }),
    attempt({ stage: 'warmup', cardId: 'a', accepted: false }),
    attempt({ stage: 'practice', cardId: 'd' }),
  ]);
  assert.equal(grades.get('a'), 'again');
  assert.equal(grades.get('b'), 'hard');
  assert.equal(grades.get('c'), 'again');
  assert.equal(grades.has('d'), false);
});

test('errors are collected from mistakes, spelling notes and task corrections', () => {
  const progress = {
    ...createProgress('l1', NOW),
    attempts: [
      attempt(),
      attempt({
        accepted: false,
        response: 'θέλω',
        feedback: { ...attempt().feedback, verdict: 'grammar_error', errorType: 'grammar', grammarTopic: 'el-present' },
      }),
      attempt({
        feedback: { ...attempt().feedback, verdict: 'minor_spelling', errorType: 'accent' },
      }),
    ],
    taskFeedback: {
      overall: 'partly' as const,
      summary: '',
      usedWell: [],
      corrections: [
        { original: 'θέλω καφές', corrected: 'θέλω καφέ', explanation: '', errorType: 'grammar' as const, grammarTopic: 'accusative' },
      ],
      criteriaMet: [true],
    },
  };
  const errors = collectErrors(progress);
  assert.equal(errors.length, 3);
  assert.deepEqual(errors.map((e) => e.errorType), ['grammar', 'accent', 'grammar']);
  assert.equal(errors[2].exerciseType, 'task');
});

test('a mistake fixed on the second try is still recorded, once', () => {
  const wrong = { ...attempt().feedback, verdict: 'grammar_error', errorType: 'grammar' };
  const progress = {
    ...createProgress('l1', NOW),
    attempts: [
      // wrong, then right
      attempt({ tries: 2, response: 'θέλει', firstResponse: 'θέλω', firstFeedback: wrong }),
      // wrong, then gave up without changing the answer
      attempt({
        accepted: false, revealed: true, tries: 1, response: 'θέλω',
        firstResponse: 'θέλω', firstFeedback: wrong,
        feedback: wrong,
      }),
      // "I don't know" straight away
      attempt({
        accepted: false, revealed: true, response: '', correctAnswer: 'νερό',
        feedback: { ...attempt().feedback, verdict: 'skipped' },
      }),
    ],
  };
  const errors = collectErrors(progress);
  assert.deepEqual(
    errors.map((e) => [e.response, e.errorType]),
    [['θέλω', 'grammar'], ['θέλω', 'grammar'], ['', 'other']],
  );
  assert.equal(errors[2].correction, 'νερό');
});

test('active time ignores long idle gaps', () => {
  assert.equal(addActiveTime(0, 1000, 31_000), 30_000);
  assert.equal(addActiveTime(0, 0, 60 * 60_000), MAX_ACTIVE_GAP_MS);
  assert.equal(addActiveTime(500, 2000, 1000), 500, 'clock going backwards adds nothing');
});

// ------------------------------------------------------------------ state

function lessonFor(id: string, deckId = 'deck') {
  const plan = planLesson({
    cards: [strong('a'), strong('b')],
    languageName: 'Greek',
    level: 'A1',
    history: [],
    now: NOW,
    random: () => 0.5,
  });
  return createLesson({
    plan,
    cards: [strong('a'), strong('b')],
    id,
    languageId: 'greek',
    languageName: 'Greek',
    motherTongue: 'Hebrew',
    deckId,
    now: NOW,
  });
}

test('an unfinished lesson is offered for resume on its own deck only', () => {
  let state = addLesson(createTutorState(), lessonFor('l1', 'deck-a'));
  assert.equal(activeLessonFor(state, 'deck-a')?.id, 'l1');
  assert.equal(activeLessonFor(state, 'deck-b'), null);

  state = updateProgress(state, 'l1', (p) => ({ ...p, stageIndex: 3, itemIndex: 2 }), NOW);
  const restored = hydrateTutorState(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.progress.l1.stageIndex, 3);
  assert.equal(restored.progress.l1.itemIndex, 2);

  const lesson = state.lessons[0];
  state = recordHistory(
    state,
    buildHistoryEntry(lesson, state.progress.l1, { difficulty: '', enjoyment: '' }, NOW.toISOString()),
  );
  assert.equal(activeLessonFor(state, 'deck-a'), null, 'finished lessons are not resumed');
  assert.equal(state.history.length, 1);
});

test('pruning keeps unfinished lessons and drops the oldest finished ones', () => {
  let state = createTutorState();
  state = addLesson(state, lessonFor('unfinished'));
  for (let i = 0; i < MAX_STORED_LESSONS + 5; i += 1) {
    state = addLesson(state, lessonFor(`done-${i}`));
    state = recordHistory(state, {
      ...buildHistoryEntry(state.lessons[0], state.progress[`done-${i}`], { difficulty: '', enjoyment: '' }, NOW.toISOString()),
    });
  }
  state = addLesson(state, lessonFor('latest'));
  assert.ok(state.lessons.some((lesson) => lesson.id === 'unfinished'));
  assert.ok(state.lessons.length <= MAX_STORED_LESSONS + 1);
  assert.equal(state.history.length, MAX_STORED_LESSONS + 5, 'history is not pruned with lessons');
  for (const id of Object.keys(state.progress)) {
    assert.ok(state.lessons.some((lesson) => lesson.id === id), 'no orphan progress');
  }
});

test('setLessonContent fills in generated content and objective', () => {
  let state = addLesson(createTutorState(), lessonFor('l1'));
  const content = validateLessonContent(rawLesson(), []).content!;
  state = setLessonContent(state, 'l1', content, 'objective');
  assert.equal(state.lessons[0].content?.practice.length, 3);
  assert.equal(state.lessons[0].objective, 'objective');
});

test('hydration survives corrupt or foreign data', () => {
  assert.deepEqual(hydrateTutorState(null).lessons, []);
  assert.deepEqual(hydrateTutorState([1, 2]).lessons, []);
  const state = hydrateTutorState({
    levels: { greek: 'A2', other: 'Z9' },
    lessons: [{ id: 1 }, lessonFor('ok')],
    progress: { ok: { lessonId: 'ok', stageIndex: 1, attempts: [] }, ghost: { lessonId: 'ghost', stageIndex: 0, attempts: [] } },
    history: [{ lessonId: 'h', goalId: 'g' }, 'bad'],
  });
  assert.deepEqual(state.levels, { greek: 'A2' });
  assert.deepEqual(state.lessons.map((l) => l.id), ['ok']);
  assert.deepEqual(Object.keys(state.progress), ['ok']);
  assert.equal(state.progress.ok.chat.length, 0, 'missing fields are defaulted');
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].status, 'completed', 'old entries default to completed');
});

// --------------------------------------------- language guards (feedback round 1)


test('guidance written in the target language is rejected, Hebrew with quoted Greek is kept', () => {
  assert.equal(looksLikeLanguage('Το σωστό άρθρο είναι «έναν».', 'Hebrew', 'Greek'), false);
  assert.equal(looksLikeLanguage('אחרי θα ήθελα באה יחסת מושא: έναν καφέ.', 'Hebrew', 'Greek'), true);
  // The app's own English UI messages are not target-language prose.
  assert.equal(looksLikeLanguage('Check the accent marks.', 'Hebrew', 'Greek'), true);
  // Same alphabet: no way to tell, so nothing is rejected.
  assert.equal(looksLikeLanguage('La respuesta correcta', 'English', 'Spanish'), true);
});

test('an answer typed in the wrong alphabet is detected', () => {
  assert.equal(answeredInWrongScript('אני רוצה קפה', 'Θέλω έναν καφέ.'), true);
  assert.equal(answeredInWrongScript('θελω εναν καφε', 'Θέλω έναν καφέ.'), false);
  assert.equal(answeredInWrongScript('שלום', 'שלום'), false);
  assert.equal(answeredInWrongScript('123', 'Θέλω'), false);
});

test('hints that contain answer words count as revealing, rule-based hints do not', () => {
  assert.equal(revealsAnswer('התחל ב-Θα ήθελα', ['Θα ήθελα μια τυρόπιτα, παρακαλώ.']), true);
  assert.equal(revealsAnswer('מה הצורה של "τυρόπιτες" ביחיד?', ['Θα ήθελα μια τυρόπιτα']), true, 'inflected form');
  assert.equal(revealsAnswer('גוף שלישי יחיד', ['θέλει']), false);
  assert.equal(revealsAnswer('איזו יחסה באה אחרי הפועל?', ['Θα ήθελα έναν καφέ.']), false);
  assert.equal(revealsAnswer('', ['θέλει']), false);
});

test('seeded shuffle is stable per item and does not favour the first position', () => {
  const options = ['right', 'wrong-a', 'wrong-b'];
  assert.deepEqual(seededShuffle(options, 'q1'), seededShuffle(options, 'q1'));
  assert.deepEqual([...seededShuffle(options, 'q1')].sort(), [...options].sort());

  let first = 0;
  const runs = 300;
  for (let i = 0; i < runs; i += 1) {
    if (seededShuffle(options, `practice-${i}|prompt`)[0] === 'right') first += 1;
  }
  assert.ok(first / runs > 0.2 && first / runs < 0.47, `answer first in ${first}/${runs}`);
});

test('keyboard locale hints come from the language name', () => {
  assert.equal(localeForLanguage('Greek'), 'el');
  assert.equal(localeForLanguage('Hebrew'), 'he');
  assert.equal(localeForLanguage('Levantine Arabic'), 'ar');
  assert.equal(localeForLanguage('Klingon'), undefined);
});

test('validator drops revealing hints', () => {
  const result = validateExercise(
    exercise({ type: 'translate', hint: 'התחל ב-Θα ήθελα', answer: 'Θα ήθελα μια τυρόπιτα.' }),
    'x',
  );
  assert.ok(typeof result === 'object' && result.hint === '');
});

test('validator removes target-language guidance and rejects a Greek grammar explanation', () => {
  const languages = { motherTongue: 'Hebrew', learningLanguage: 'Greek' };
  const greekExplanation = rawLesson({
    practice: [
      exercise({ type: 'translate', explanation: 'Το σωστό άρθρο είναι «έναν».' }),
      exercise({ type: 'cloze', prompt: 'Θα ___ έναν καφέ.', answer: 'ήθελα', explanation: 'צורה מנומסת' }),
      exercise({ type: 'word_order', options: ['Θα', 'ήθελα', 'νερό'], answer: 'Θα ήθελα νερό' }),
    ],
  });
  const kept = validateLessonContent(greekExplanation, [], languages);
  assert.ok(kept.content);
  assert.equal(kept.content.practice[0].explanation, '', 'Greek explanation removed');
  assert.equal(kept.content.practice[1].explanation, 'צורה מנומסת', 'Hebrew kept');
  assert.ok(kept.issues.some((issue) => issue.includes('not in Hebrew')));

  const badFocus = rawLesson({
    focus: { grammarId: 'g', title: 'θα ήθελα', explanation: 'Χρησιμοποιούμε το θα ήθελα για ευγενικά αιτήματα.', examples: [] },
  });
  assert.equal(validateLessonContent(badFocus, [], languages).content, null);
  // Without language information the old behaviour is unchanged.
  assert.ok(validateLessonContent(badFocus, []).content);
});

// ------------------------------------------- clue leaks (feedback round 2)

test('hints that quote the start of the answer count as revealing', () => {
  assert.equal(revealsAnswer('מתחיל ב-ν', ['νερό']), true);
  assert.equal(revealsAnswer('התחל ב-Θα', ['Θα ήθελα μια τυρόπιτα.']), true);
  assert.equal(revealsAnswer('המילה מתחילה באות ת', ['τυρόπιτα']), false, 'Hebrew letter names are not quoted Greek');
  assert.equal(revealsAnswer('גוף שלישי יחיד', ['θέλει']), false);
  // Same alphabet: short words are not treated as prefixes.
  assert.equal(revealsAnswer('a polite form', ['agua por favor']), false);
});

test('multiple choice allows a second try only when it is not a coin toss', () => {
  assert.equal(choiceRetryAllowed(3), false);
  assert.equal(choiceRetryAllowed(4), true);
  assert.equal(choiceRetryAllowed(2), false);
});

// ------------------------------------------------------ in-app keyboard


const typed = (keys: Parameters<typeof applyKey>[1][], text = '') =>
  keys.reduce<KeyboardState>((state, key) => applyKey(state, key), {
    text,
    selection: { start: text.length, end: text.length },
    shift: false,
    pending: null,
  });
const ch = (value: string) => ({ kind: 'char' as const, value });

test('every supported language has a keyboard, unknown ones do not', () => {
  for (const name of ['Greek', 'Levantine Arabic', 'Spanish', 'French', 'Italian', 'German', 'Portuguese', 'Turkish', 'Russian', 'English', 'Hebrew']) {
    assert.ok(layoutForLanguage(name), name);
  }
  assert.equal(layoutForLanguage('Arabic')!.id, 'arabic', 'older folder names still match');
  assert.equal(layoutForLanguage('Klingon'), null);
});

const keyEvent = (code: string, key: string, shiftKey = false) => ({
  code, key, shiftKey, ctrlKey: false, metaKey: false, altKey: false,
});

test('computer keys type the learning language by position', () => {
  const greek = layoutForLanguage('Greek')!;
  const map = physicalKeyMap(greek);
  const isGreek = (c: string) => /[Ͱ-Ͽἀ-῿]/u.test(c);
  // An English or Hebrew computer layout: the A key becomes α, W becomes ς.
  assert.deepEqual(mapPhysicalKey(greek, map, keyEvent('KeyA', 'a'), isGreek), { kind: 'char', value: 'α', code: 'KeyA' });
  assert.equal((mapPhysicalKey(greek, map, keyEvent('KeyW', "'"), isGreek) as { value: string }).value, 'ς');
  // ; is the accent dead key, Shift+; the diaeresis, as on a Greek keyboard.
  assert.equal(mapPhysicalKey(greek, map, keyEvent('Semicolon', ';'), isGreek)?.kind, 'accent');
  assert.equal(mapPhysicalKey(greek, map, keyEvent('Semicolon', ':', true), isGreek)?.kind, 'diaeresis');
  // A computer that already types Greek, shortcuts, and unmapped keys pass through.
  assert.equal(mapPhysicalKey(greek, map, keyEvent('KeyA', 'α'), isGreek), null);
  assert.equal(mapPhysicalKey(greek, map, { ...keyEvent('KeyC', 'c'), ctrlKey: true }, isGreek), null);
  assert.equal(mapPhysicalKey(greek, map, keyEvent('Enter', 'Enter'), isGreek), null);

  const russian = layoutForLanguage('Russian')!;
  assert.equal((mapPhysicalKey(russian, physicalKeyMap(russian), keyEvent('KeyA', 'a'), () => false) as { value: string }).value, 'ф');
  const arabic = layoutForLanguage('Levantine Arabic')!;
  assert.equal((mapPhysicalKey(arabic, physicalKeyMap(arabic), keyEvent('KeyH', 'י'), () => false) as { value: string }).value, 'ا');
  // Latin languages only remap when the computer types another alphabet.
  const spanish = layoutForLanguage('Spanish')!;
  const isLatin = (c: string) => /[A-Za-z]/.test(c);
  assert.equal(mapPhysicalKey(spanish, physicalKeyMap(spanish), keyEvent('KeyA', 'a'), isLatin), null);
  assert.equal((mapPhysicalKey(spanish, physicalKeyMap(spanish), keyEvent('KeyA', 'ש'), isLatin) as { value: string }).value, 'a');
});

test('capitals follow each language: Turkish dotted İ, no capitals in Arabic', () => {
  const state = { text: '', selection: { start: 0, end: 0 }, shift: true, pending: null };
  assert.equal(applyKey(state, { kind: 'char', value: 'i' }, 'tr').text, 'İ');
  assert.equal(layoutForLanguage('Levantine Arabic')!.cased, false);
});

test('the accent key puts a tonos on the next vowel, then switches off', () => {
  const state = typed([ch('ν'), ch('ε'), ch('ρ'), { kind: 'accent' }, ch('ο'), ch('ς')]);
  assert.equal(state.text, 'νερός');
  assert.equal(state.pending, null);
  // Pressing the accent twice cancels it.
  assert.equal(typed([{ kind: 'accent' }, { kind: 'accent' }, ch('α')]).text, 'α');
});

test('diaeresis and accent combine, shift is one-shot, final sigma capitalises to Σ', () => {
  assert.equal(typed([{ kind: 'diaeresis' }, ch('ι')]).text, 'ϊ');
  assert.equal(typed([{ kind: 'shift' }, ch('θ'), ch('α')]).text, 'Θα');
  assert.equal(typed([{ kind: 'shift' }, ch('ς')]).text, 'Σ');
  assert.equal(typed([{ kind: 'shift' }, { kind: 'accent' }, ch('ο')]).text, 'Ό');
});

test('keys edit at the caret, and backspace handles selections', () => {
  const middle = applyKey(
    { text: 'θλω', selection: { start: 1, end: 1 }, shift: false, pending: null },
    ch('έ'),
  );
  assert.equal(middle.text, 'θέλω');
  assert.deepEqual(middle.selection, { start: 2, end: 2 });

  const erased = applyKey(
    { text: 'θέλω', selection: { start: 1, end: 3 }, shift: false, pending: null },
    { kind: 'backspace' },
  );
  assert.equal(erased.text, 'θω');
  assert.equal(typed([{ kind: 'backspace' }]).text, '', 'backspace on empty text is harmless');
  assert.equal(typed([{ kind: 'space' }], 'Θα').text, 'Θα ');
});

// ------------------------------------------- fill-in-the-blank as a choice

test('a cloze keeps its options with the answer among them', () => {
  const result = validateExercise(
    exercise({ type: 'cloze', prompt: 'Θέλω ένα ___.', answer: 'νερό', options: ['σπίτι', 'νερό', 'αύριο', 'Νερό!'] }),
    'x',
  );
  assert.ok(typeof result === 'object');
  assert.deepEqual(result.options, ['νερό', 'σπίτι', 'αύριο'], 'duplicates collapse, answer first before shuffling');

  const noOptions = validateExercise(exercise({ type: 'cloze', prompt: 'Θέλω ένα ___.', answer: 'νερό' }), 'x');
  assert.ok(typeof noOptions === 'object' && noOptions.options.length === 0);
});

test('older clozes get distractors from the lesson, never forms of the answer', () => {
  const options = clozeOptions(
    { answer: 'καφέ', options: [] },
    ['καφές', 'νερό', 'καφέ', 'σπίτι', 'αύριο', 'γεια σου'],
    (candidates) => candidates,
  );
  assert.equal(options[0], 'καφέ');
  assert.ok(!options.includes('καφές'), 'another form of the answer would also fit');
  assert.ok(!options.includes('γεια σου'), 'phrases are not used as single-word options');
  assert.deepEqual(options.slice(1), ['νερό', 'σπίτι', 'αύριο']);
});

test('conjugation stays a typed answer', () => {
  const result = validateExercise(
    exercise({ type: 'conjugation', prompt: 'Η Άννα ___ (θέλω) νερό.', answer: 'θέλει', options: ['θέλει', 'θέλω'] }),
    'x',
  );
  assert.ok(typeof result === 'object' && result.options.length === 0);
});

test('the right option rotates position from question to question', () => {
  const options = ['right', 'b', 'c', 'd'];
  const positions = Array.from({ length: 8 }, (_, i) =>
    arrangeOptions(options, 'right', 'lesson-1|practice', i + 1).indexOf('right'),
  );
  for (let i = 1; i < positions.length; i += 1) {
    assert.notEqual(positions[i], positions[i - 1], `same slot twice: ${positions}`);
  }
  assert.equal(new Set(positions).size, 4, 'every slot is used');
  assert.deepEqual(
    [...arrangeOptions(options, 'right', 'x', 3)].sort(),
    [...options].sort(),
    'nothing lost or added',
  );
  assert.deepEqual(arrangeOptions(options, 'right', 'x', 3), arrangeOptions(options, 'right', 'x', 3), 'stable');
});

test('keys without a position code are inferred from the English character', () => {
  const greek = layoutForLanguage('Greek')!;
  const map = physicalKeyMap(greek);
  const isGreek = (c: string) => /[Ͱ-Ͽ]/u.test(c);
  assert.equal(mapPhysicalKey(greek, map, keyEvent('', ';'), isGreek)?.kind, 'accent');
  assert.equal(mapPhysicalKey(greek, map, keyEvent('', ':'), isGreek)?.kind, 'diaeresis');
  assert.equal((mapPhysicalKey(greek, map, keyEvent('', 'a'), isGreek) as { value: string }).value, 'α');
  assert.equal(mapPhysicalKey(greek, map, keyEvent('', '7'), isGreek), null);
});

// ---------------------------------------------- closing story (phase 4)

const storyLines = [
  { text: 'Η Άννα πήγε στο καφέ.', translation: 'אנה הלכה לבית הקפה.' },
  { text: 'Θα ήθελε έναν καφέ.', translation: 'היא רצתה קפה.' },
  { text: 'Ο σερβιτόρος ήταν φίλος της.', translation: 'המלצר היה חבר שלה.' },
  { text: 'Μίλησαν για τη θάλασσα.', translation: 'הם דיברו על הים.' },
  { text: 'Μετά ήπιε νερό.', translation: 'אחר כך היא שתתה מים.' },
];
const storyRaw = (overrides: Record<string, unknown> = {}) => ({
  title: 'Στο καφέ',
  lines: storyLines,
  glossary: [
    { form: 'σερβιτόρος', lemma: 'σερβιτόρος', translation: 'מלצר', note: '' },
    { form: 'αεροπλάνο', lemma: 'αεροπλάνο', translation: 'מטוס', note: 'not in the story' },
  ],
  questions: [
    { prompt: 'Πού πήγε η Άννα;', options: ['Στο καφέ', 'Στη θάλασσα', 'Στο σπίτι', 'Στο σχολείο'], answer: 'Στο καφέ', explanation: 'כתוב בשורה הראשונה.' },
    { prompt: 'Broken', options: ['α'], answer: 'β', explanation: '' },
  ],
  ...overrides,
});
const withStory = (story: unknown) => {
  const { task: _task, ...rest } = rawLesson() as Record<string, unknown>;
  return { ...rest, story };
};

test('a lesson ending with a story is valid without a task', () => {
  const result = validateLessonContent(withStory(storyRaw()), []);
  assert.ok(result.content);
  assert.equal(result.content.task, undefined);
  const story = result.content.story!;
  assert.equal(story.kind, 'story');
  assert.equal(story.lines.length, 5);
  assert.deepEqual(story.glossary.map((entry) => entry.form), ['σερβιτόρος'], 'glosses only for words in the story');
  assert.equal(story.questions.length, 1, 'the broken question is dropped');
  assert.equal(story.questions[0].id, 'story-question-1');
});

test('a story that is too short or has no usable question does not count', () => {
  assert.equal(validateLessonContent(withStory(storyRaw({ lines: storyLines.slice(0, 2) })), []).content, null);
  assert.equal(validateLessonContent(withStory(storyRaw({ questions: [] })), []).content, null);
});

test('a story is cut to fit the voice limit, never past it', () => {
  const long = Array.from({ length: 90 }, (_, i) => ({ text: `Πρόταση νούμερο ${i} για την ιστορία μας σήμερα.`, translation: '' }));
  const story = validateLessonContent(withStory(storyRaw({ lines: long })), []).content!.story!;
  const chars = story.lines.reduce((sum, line) => sum + line.text.length + 1, 0);
  assert.ok(chars <= 3601, `${chars} characters`);
  assert.ok(story.lines.length <= 40);
});

test('a long story keeps its paragraphs, and a C1 essay length fits', () => {
  const essay = Array.from({ length: 32 }, (_, i) => ({
    text: `Η πρόταση ${i} λέει κάτι για τη ζωή στην πόλη.`,
    translation: '',
    paragraphStart: i === 0 || i === 10 || i === 21,
  }));
  const story = validateLessonContent(withStory(storyRaw({ lines: essay })), []).content!.story!;
  assert.equal(story.lines.length, 32, 'about 300 words are not cut');
  assert.deepEqual(
    story.lines.flatMap((line, index) => (line.paragraph ? [index] : [])),
    [10, 21],
    'the first line needs no mark',
  );
});

test('story guidance in the wrong language is removed like any other', () => {
  const raw = withStory(
    storyRaw({
      questions: [
        { prompt: 'Πού πήγε η Άννα;', options: ['Στο καφέ', 'Στη θάλασσα', 'Στο σπίτι'], answer: 'Στο καφέ', explanation: 'Η Άννα πήγε στο καφέ, το λέει η πρώτη πρόταση.' },
      ],
    }),
  );
  const story = validateLessonContent(raw, [], { motherTongue: 'Hebrew', learningLanguage: 'Greek' }).content!.story!;
  assert.equal(story.questions[0].explanation, '');
  assert.equal(story.lines[0].translation, 'אנה הלכה לבית הקפה.');
});

test('the story result: all right on one’s own = achieved, half = partly', () => {
  const story = (overrides: Record<string, unknown>) => attempt({ stage: 'task', ...overrides });
  assert.equal(storyOverall([story({}), story({}), story({})]), 'achieved');
  assert.equal(storyOverall([story({}), story({ tries: 2 }), story({ accepted: false })]), 'partly');
  assert.equal(storyOverall([story({ accepted: false }), story({ accepted: false }), story({})]), 'not_yet');
  assert.equal(storyOverall([attempt({ stage: 'practice' })]), 'skipped');
});

// ------------------------------------------- error correction as a choice

test('an error correction must change one word, and offers sentences to choose from', () => {
  const ok = validateExercise(
    exercise({
      type: 'error_correction',
      prompt: 'Θα ήθελα ένας καφές.',
      answer: 'Θα ήθελα έναν καφέ.',
      options: ['Θα ήθελα ένας καφέ.', 'Θα ήθελα έναν καφέ.', 'Θα ήθελα ένας καφές.', 'Θα ήθελα ένα καφές.'],
    }),
    'x',
  );
  assert.ok(typeof ok === 'object');
  assert.equal(ok.options[0], 'Θα ήθελα έναν καφέ.');
  assert.equal(ok.options.length, 4);

  // The case from the lesson: "πιος" is not a mistake in "από εδώ".
  assert.equal(
    typeof validateExercise(
      exercise({ type: 'error_correction', prompt: 'Μπορούμε να μιλήσουμε πιος.', answer: 'Μπορούμε να μιλήσουμε από εδώ.' }),
      'x',
    ),
    'string',
  );
  // Without enough options it stays a typed answer.
  const typed = validateExercise(
    exercise({ type: 'error_correction', prompt: 'Θα ήθελα έναν καφές.', answer: 'Θα ήθελα έναν καφέ.' }),
    'x',
  );
  assert.ok(typeof typed === 'object' && typed.options.length === 0);
});

test('a realistic mistake is a wrong form of the right words, not a different sentence', () => {
  assert.equal(isRealisticMistake('Θα ήθελα ένας καφές.', 'Θα ήθελα έναν καφέ.'), true, 'case error on article and noun');
  assert.equal(isRealisticMistake('Η Άννα θέλω νερό.', 'Η Άννα θέλει νερό.'), true, 'wrong verb ending');
  assert.equal(isRealisticMistake('Θέλω καφέ.', 'Θέλω έναν καφέ.'), true, 'missing article');
  assert.equal(isRealisticMistake('Θέλει νερό η Άννα;', 'Η Άννα θέλει νερό;'), true, 'word order');
  assert.equal(isRealisticMistake('Μπορούμε να μιλήσουμε πιος.', 'Μπορούμε να μιλήσουμε από εδώ.'), false, 'the lesson case');
  assert.equal(isRealisticMistake('Θέλω τσάι.', 'Θέλω νερό.'), false, 'a different word');
  assert.equal(isRealisticMistake('Θέλω νερό.', 'Θέλω νερό!'), false, 'no mistake at all');
});
