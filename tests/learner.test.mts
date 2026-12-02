import assert from 'node:assert/strict';
import test from 'node:test';

import { buildHistoryEntry, collectEvidence } from '../src/tutor/assessment.ts';
import {
  buildLearnerModel,
  controlFor,
  levelUpSuggestion,
  masteryFrom,
  MIN_ATTEMPTS,
  supportFor,
  weakGrammar,
  wordsToReinforce,
} from '../src/tutor/learnerModel.ts';
import { chooseAdaptiveGoal, createLesson, planLesson } from '../src/tutor/planner.ts';
import { curriculumFor } from '../src/tutor/curriculum.ts';
import {
  addLesson,
  createProgress,
  createTutorState,
  hydrateTutorState,
  mergeTutorStates,
  recordHistory,
  setLevel,
  syncableTutorState,
  updateProgress,
} from '../src/tutor/state.ts';
import type { EvidenceItem, LessonHistoryEntry } from '../src/tutor/types.ts';

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function evidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    skill: 'grammar',
    grammarId: 'el-thelo',
    word: '',
    knowledge: '',
    exerciseType: 'cloze',
    score: 1,
    at: at(0),
    ...overrides,
  };
}

function entry(
  lessonId: string,
  items: EvidenceItem[],
  overrides: Partial<LessonHistoryEntry> = {},
): LessonHistoryEntry {
  return {
    lessonId,
    status: 'completed',
    goalId: 'el-a1-cafe',
    canDo: 'Order food',
    level: 'A1',
    languageId: 'greek',
    deckId: 'deck',
    startedAt: at(0),
    completedAt: items[items.length - 1]?.at ?? at(0),
    activeMs: 60_000,
    itemsTotal: items.length,
    itemsAccepted: items.length,
    itemsIndependent: items.length,
    hintsUsed: 0,
    skippedStages: [],
    taskOverall: 'achieved',
    errors: [],
    rating: { difficulty: '', enjoyment: '' },
    evidence: items,
    focusGrammarId: '',
    ...overrides,
  };
}

const model = (history: LessonHistoryEntry[], cards = []) =>
  buildLearnerModel({ history, languageId: 'greek', languageName: 'Greek', cards });

// ------------------------------------------------------------ mastery

test('too little evidence is "not assessed", never a made-up score', () => {
  const few = masteryFrom(
    Array.from({ length: MIN_ATTEMPTS - 1 }, (_, i) => ({ score: 1, at: at(i), lessonId: 'a' })),
  );
  assert.equal(few.status, 'not_assessed');
  assert.equal(few.score, null);
  assert.equal(masteryFrom([]).status, 'not_assessed');
});

test('recent answers weigh more than old ones', () => {
  const oldFailures = Array.from({ length: 10 }, (_, i) => ({ score: 0, at: at(i), lessonId: 'a' }));
  const recentSuccess = Array.from({ length: 10 }, (_, i) => ({ score: 1, at: at(100 + i), lessonId: 'b' }));
  const improving = masteryFrom([...oldFailures, ...recentSuccess]);
  assert.ok(improving.score! > 0.5, `score ${improving.score}`);
  assert.ok(improving.trend! > 0, 'trend shows improvement');

  const declining = masteryFrom([
    ...oldFailures.map((s) => ({ ...s, score: 1 })),
    ...recentSuccess.map((s) => ({ ...s, score: 0 })),
  ]);
  assert.ok(declining.score! < 0.5);
  assert.ok(declining.trend! < 0);
});

test('the difficulty controller never acts on a single lesson', () => {
  const oneLesson = masteryFrom(
    Array.from({ length: 12 }, (_, i) => ({ score: 0, at: at(i), lessonId: 'only' })),
  );
  assert.equal(oneLesson.status, 'weak');
  assert.equal(controlFor(oneLesson), 'not_enough_data');

  const twoLessons = masteryFrom(
    Array.from({ length: 12 }, (_, i) => ({ score: 0, at: at(i), lessonId: i < 6 ? 'a' : 'b' })),
  );
  assert.equal(controlFor(twoLessons), 'ease');
});

test('controller thresholds follow the brief', () => {
  const at90 = (score: number) =>
    controlFor(
      masteryFrom(
        Array.from({ length: 10 }, (_, i) => ({ score, at: at(i), lessonId: i < 5 ? 'a' : 'b' })),
      ),
    );
  assert.equal(at90(1), 'raise');
  assert.equal(at90(0.8), 'keep');
  assert.equal(at90(0.65), 'reinforce');
  assert.equal(at90(0.5), 'ease');
});

// ------------------------------------------------------------ model

test('the model separates skills and grammar topics, and other languages are ignored', () => {
  const history = [
    entry('l1', [
      ...Array.from({ length: 5 }, (_, i) => evidence({ score: 0, at: at(i) })),
      ...Array.from({ length: 5 }, (_, i) =>
        evidence({ skill: 'vocabulary', grammarId: '', score: 1, at: at(10 + i) }),
      ),
    ]),
    entry('other', [evidence({ score: 1 })], { languageId: 'arabic' }),
  ];
  const m = model(history);
  assert.equal(m.skills.grammar.status, 'weak');
  assert.equal(m.skills.vocabulary.status, 'strong');
  assert.equal(m.skills.listening.status, 'not_assessed');
  assert.equal(m.grammar[0].id, 'el-thelo');
  assert.equal(m.grammar[0].label, 'θέλω / θα ήθελα + noun', 'label from the curriculum');
  assert.equal(m.lessonsCompleted, 1);
  assert.deepEqual(weakGrammar(m).map((topic) => topic.id), ['el-thelo']);
});

test('entries saved before Phase 2 (no evidence) add nothing instead of guesses', () => {
  const legacy = entry('old', []);
  delete (legacy as Partial<LessonHistoryEntry>).evidence;
  const m = model([legacy]);
  assert.equal(m.lessonsCompleted, 1);
  assert.equal(m.overall.status, 'not_assessed');
  assert.equal(m.grammar.length, 0);
});

test('word knowledge is tracked per kind, and weak recall marks a word for reinforcement', () => {
  const items = [
    ...Array.from({ length: 4 }, (_, i) =>
      evidence({ skill: 'vocabulary', grammarId: '', word: 'νερό', knowledge: 'recognition', score: 1, at: at(i) }),
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      evidence({ skill: 'vocabulary', grammarId: '', word: 'νερό', knowledge: 'recall', score: 0, at: at(10 + i) }),
    ),
  ];
  const m = model([entry('l1', items)], [
    { term: 'νερό', known: 5, missed: 0, streak: 4, ease: 2.6 },
  ] as never);
  const word = m.words.find((w) => w.term === 'νερό')!;
  assert.equal(word.recognition.status, 'strong');
  assert.equal(word.recall.status, 'weak');
  assert.equal(word.active.status, 'not_assessed');
  assert.equal(word.card, 'strong');
  assert.deepEqual(wordsToReinforce(m), ['νερο']);
});

test('recent errors are the newest distinct ones', () => {
  const error = (correction: string, word = '') => ({
    errorType: 'grammar' as const,
    grammarTopic: '',
    word,
    response: 'x',
    correction,
    exerciseType: 'cloze' as const,
    hintUsed: false,
    at: at(0),
  });
  const m = model([
    entry('l1', [evidence()], { completedAt: at(1), errors: [error('θέλει'), error('έναν καφέ')] }),
    entry('l2', [evidence({ at: at(5) })], { completedAt: at(5), errors: [error('θέλει', 'θέλω')] }),
  ]);
  assert.deepEqual(m.recentErrors.map((e) => e.correction), ['θέλει', 'έναν καφέ']);
});

test('support and level-up suggestions need several lessons of evidence', () => {
  const strongLessons = ['a', 'b', 'c'].map((id, n) =>
    entry(id, Array.from({ length: 4 }, (_, i) => evidence({ score: 1, at: at(n * 10 + i) }))),
  );
  const strong = model(strongLessons);
  assert.equal(supportFor(strong), 'stretch');
  assert.equal(levelUpSuggestion(strong, 'A1'), 'A2');
  assert.equal(levelUpSuggestion(model(strongLessons.slice(0, 2)), 'A1'), null, 'two lessons are not enough');
  assert.equal(levelUpSuggestion(strong, 'C2'), null);

  const struggling = model(
    ['a', 'b'].map((id, n) =>
      entry(id, Array.from({ length: 5 }, (_, i) => evidence({ score: 0, at: at(n * 10 + i) }))),
    ),
  );
  assert.equal(supportFor(struggling), 'more');
  assert.equal(supportFor(null), 'standard');
});

// ------------------------------------------------------------ planner

const strongCard = (id: string, term: string) => ({
  id,
  term,
  translation: `t-${id}`,
  known: 6,
  missed: 0,
  streak: 4,
  ease: 2.6,
  nextReviewAt: new Date('2027-06-01').toISOString(),
});

test('a weak topic is revisited through a goal that uses it, but not twice in a row', () => {
  const goals = curriculumFor('Greek');
  const weakThelo = model([
    entry('a', Array.from({ length: 5 }, (_, i) => evidence({ score: 0, at: at(i) }))),
  ]);
  const first = chooseAdaptiveGoal(goals, 'A1', [], weakThelo);
  assert.equal(first.focusGrammarId, 'el-thelo');
  assert.ok(first.goal.grammar.some((point) => point.id === 'el-thelo'));
  assert.match(first.reasons[0], /Revisiting/);

  const afterReview = chooseAdaptiveGoal(
    goals,
    'A1',
    [{ goalId: first.goal.id, completedAt: at(50), status: 'completed', focusGrammarId: 'el-thelo' }],
    weakThelo,
  );
  assert.equal(afterReview.focusGrammarId, '', 'next lesson brings new material');

  const noModel = chooseAdaptiveGoal(goals, 'A1', [], null);
  assert.equal(noModel.focusGrammarId, '');
  assert.match(noModel.reasons[0], /Next new goal/);
});

test('the plan carries support, reinforced words and recent mistakes in the target language only', () => {
  const cards = [
    ...Array.from({ length: 9 }, (_, i) => strongCard(`s${i}`, `λέξη${i}`)),
    strongCard('water', 'νερό'),
  ];
  const history = ['a', 'b'].map((id, n) =>
    entry(
      id,
      [
        ...Array.from({ length: 5 }, (_, i) => evidence({ score: 0, at: at(n * 10 + i) })),
        evidence({ skill: 'vocabulary', grammarId: '', word: 'νερό', knowledge: 'contextual', score: 0, at: at(n * 10 + 6) }),
      ],
      {
        completedAt: at(n * 10 + 7),
        errors: [
          { errorType: 'grammar', grammarTopic: '', word: 'νερό', response: 'ένας καφές', correction: 'έναν καφέ', exerciseType: 'error_correction', hintUsed: false, at: at(1) },
          { errorType: 'other', grammarTopic: '', word: '', response: 'מים', correction: 'מים קרים', exerciseType: 'warmup', hintUsed: false, at: at(1) },
        ],
      },
    ),
  );
  const m = model(history);
  const plan = planLesson({
    cards,
    languageName: 'Greek',
    level: 'A1',
    history,
    model: m,
    random: () => 0.5,
  });

  assert.equal(plan.support, 'more');
  assert.equal(plan.exerciseCount, 7);
  const water = plan.targetWords.find((word) => word.term === 'νερό');
  assert.equal(water?.role, 'weak', 'a word missed in lessons is reinforced despite a strong card');
  assert.deepEqual(plan.recycleErrors, [{ wrong: 'ένας καφές', correct: 'έναν καφέ' }]);
  assert.ok(plan.reasons.some((reason) => reason.includes('Bringing back 1 word')));

  const lesson = createLesson({
    plan,
    cards,
    id: 'l',
    languageId: 'greek',
    languageName: 'Greek',
    motherTongue: 'Hebrew',
    deckId: 'deck',
  });
  assert.equal(lesson.support, 'more');
  assert.deepEqual(lesson.reasons, plan.reasons);
});

test('a goal the learner picked is honoured and not presented as adaptive', () => {
  const plan = planLesson({
    cards: [strongCard('a', 'νερό')],
    languageName: 'Greek',
    level: 'A2',
    history: [],
    goalId: 'el-a2-weekend',
  });
  assert.equal(plan.goal.id, 'el-a2-weekend');
  assert.equal(plan.focusGrammarId, '');
  assert.deepEqual(plan.reasons, ['You chose this goal.']);
});

// ------------------------------------------------------------ evidence

test('evidence separates recognition, recall, use in context and active use', () => {
  const plan = planLesson({
    cards: [strongCard('a', 'νερό'), strongCard('b', 'καφές')],
    languageName: 'Greek',
    level: 'A1',
    history: [],
    random: () => 0.5,
  });
  const lesson = createLesson({
    plan,
    cards: [strongCard('a', 'νερό'), strongCard('b', 'καφές')],
    id: 'l1',
    languageId: 'greek',
    languageName: 'Greek',
    motherTongue: 'Hebrew',
    deckId: 'deck',
  });
  lesson.content = {
    input: { kind: 'dialogue', title: '', lines: [], glossary: [], questions: [] },
    focus: { grammarId: '', title: '', explanation: 'x', examples: [] },
    practice: [],
    task: { kind: 'roleplay', instructions: 'x', aiRole: '', opener: '', openerTranslation: '', successCriteria: [] },
    newWords: [],
    targetCoverage: 1,
  };
  const base = {
    stage: 'warmup' as const,
    exerciseType: 'warmup' as const,
    skill: 'vocabulary' as const,
    strand: 'fluency' as const,
    response: 'x',
    accepted: true,
    feedback: { verdict: 'correct' as const, whatWasGood: '', whatToFix: '', why: '', betterVersion: '', errorType: 'none' as const, grammarTopic: '', source: 'local' as const },
    tries: 1,
    hintsUsed: 0,
    revealed: false,
    cardId: '',
    grammarId: '',
    targetWord: 'νερό',
    correctAnswer: 'x',
    at: at(0),
  };
  const [recognition, recall] = lesson.warmup;
  const progress = {
    ...createProgress('l1', new Date(T0)),
    attempts: [
      { ...base, itemId: recognition.id },
      { ...base, itemId: recall.id, tries: 2 },
      { ...base, itemId: 'practice-1', stage: 'practice' as const, exerciseType: 'cloze' as const, skill: 'grammar' as const, grammarId: 'el-thelo' },
      { ...base, itemId: 'practice-2', stage: 'practice' as const, exerciseType: 'multiple_choice' as const, accepted: false },
      { ...base, itemId: 'question-1', stage: 'input' as const, exerciseType: 'multiple_choice' as const, skill: 'reading' as const, targetWord: '' },
    ],
    chat: [
      { role: 'tutor' as const, text: 'Τι θα θέλατε;', translation: '', correction: '' },
      { role: 'learner' as const, text: 'Θα ήθελα έναν καφέ και νερό.', translation: '', correction: '' },
    ],
    taskFeedback: { overall: 'partly' as const, summary: '', usedWell: [], corrections: [], criteriaMet: [] },
  };

  const items = collectEvidence(lesson, progress);
  assert.deepEqual(
    items.map((item) => [item.knowledge, item.score]),
    [
      ['recognition', 1],
      ['recall', 0.5],
      ['contextual', 1],
      ['recognition', 0],
      ['', 1],
      ['', 0.5],
      ['active', 1],
      ['active', 1],
    ],
  );
  assert.equal(items[5].skill, 'fluency', 'a role-play counts as conversation');

  const history = buildHistoryEntry(lesson, progress, { difficulty: '', enjoyment: '' }, at(30));
  assert.equal(history.evidence?.length, 8);
  assert.equal(history.focusGrammarId, '');
});

// ------------------------------------------------------------ sync merge

function lessonFixture(id: string, createdMinutes: number) {
  const plan = planLesson({
    cards: [strongCard('a', 'νερό')],
    languageName: 'Greek',
    level: 'A1',
    history: [],
    random: () => 0.5,
  });
  return createLesson({
    plan,
    cards: [strongCard('a', 'νερό')],
    id,
    languageId: 'greek',
    languageName: 'Greek',
    motherTongue: 'Hebrew',
    deckId: 'deck',
    now: new Date(T0 + createdMinutes * 60_000),
  });
}

test('merging two devices keeps lessons and history from both', () => {
  let phone = addLesson(createTutorState(), lessonFixture('phone-lesson', 1));
  phone = recordHistory(phone, entry('phone-lesson', [evidence({ at: at(5) })]));
  let laptop = addLesson(createTutorState(), lessonFixture('laptop-lesson', 2));
  laptop = recordHistory(laptop, entry('laptop-lesson', [evidence({ at: at(6) })]));

  const merged = mergeTutorStates(phone, laptop);
  assert.deepEqual(merged.history.map((h) => h.lessonId).sort(), ['laptop-lesson', 'phone-lesson']);
  assert.deepEqual(merged.lessons.map((l) => l.id).sort(), ['laptop-lesson', 'phone-lesson']);
  assert.deepEqual(
    mergeTutorStates(laptop, phone).history.map((h) => h.lessonId).sort(),
    merged.history.map((h) => h.lessonId).sort(),
    'merge order does not matter',
  );
});

test('a completed lesson is never undone by an older in-progress copy', () => {
  const lesson = lessonFixture('l', 1);
  let ahead = addLesson(createTutorState(), lesson);
  ahead = updateProgress(ahead, 'l', (p) => ({ ...p, stageIndex: 5 }), new Date(T0 + 10 * 60_000));
  ahead = recordHistory(ahead, entry('l', [evidence({ at: at(11) })], { completedAt: at(11) }));

  let behind = addLesson(createTutorState(), lesson);
  behind = updateProgress(behind, 'l', (p) => ({ ...p, stageIndex: 2 }), new Date(T0 + 20 * 60_000));
  behind = recordHistory(behind, entry('l', [], { status: 'abandoned', completedAt: at(1) }));

  const merged = mergeTutorStates(behind, ahead);
  assert.equal(merged.history[0].status, 'completed');
  assert.ok(merged.progress.l.completedAt, 'completion is sticky');
});

test('levels merge by the most recent choice', () => {
  const older = setLevel(createTutorState(), 'greek', 'A1', new Date(T0));
  const newer = setLevel(createTutorState(), 'greek', 'A2', new Date(T0 + 60_000));
  assert.equal(mergeTutorStates(older, newer).levels.greek, 'A2');
  assert.equal(mergeTutorStates(newer, older).levels.greek, 'A2');
  const roundTrip = hydrateTutorState(JSON.parse(JSON.stringify(newer)));
  assert.ok(roundTrip.levelsUpdatedAt?.greek, 'timestamps survive storage');
});

test('the uploaded copy drops content of finished lessons, and merge keeps the local content', () => {
  const lesson = lessonFixture('l', 1);
  lesson.content = {
    input: { kind: 'dialogue', title: '', lines: [], glossary: [], questions: [] },
    focus: { grammarId: '', title: '', explanation: 'x', examples: [] },
    practice: [],
    task: { kind: 'writing', instructions: 'x', aiRole: '', opener: '', openerTranslation: '', successCriteria: [] },
    newWords: [],
    targetCoverage: 1,
  };
  let state = addLesson(createTutorState(), lesson);
  state = recordHistory(state, entry('l', [evidence()]));

  const uploaded = syncableTutorState(state);
  assert.equal(uploaded.lessons[0].content, null);
  assert.deepEqual(uploaded.progress.l.attempts, []);
  assert.ok(mergeTutorStates(state, uploaded).lessons[0].content, 'local content is not lost');
});
