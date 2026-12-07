import assert from 'node:assert/strict';
import test from 'node:test';

import { curriculumFor } from '../src/tutor/curriculum.ts';
import { buildLearnerModel } from '../src/tutor/learnerModel.ts';
import {
  canDoMap,
  frequentMistakes,
  levelCoverage,
  nextBestAction,
  vocabularyCounts,
  weeklyTrend,
} from '../src/tutor/progress.ts';
import type { EvidenceItem, LessonHistoryEntry } from '../src/tutor/types.ts';

const NOW = new Date('2026-12-04T12:00:00');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

function entry(overrides: Partial<LessonHistoryEntry> = {}): LessonHistoryEntry {
  return {
    lessonId: `l-${Math.random()}`,
    status: 'completed',
    goalId: 'el-a1-cafe',
    canDo: 'Order food and drinks in a café',
    level: 'A1',
    languageId: 'greek',
    deckId: 'deck',
    startedAt: daysAgo(1),
    completedAt: daysAgo(1),
    activeMs: 60_000,
    itemsTotal: 10,
    itemsAccepted: 9,
    itemsIndependent: 8,
    hintsUsed: 0,
    skippedStages: [],
    taskOverall: 'achieved',
    errors: [],
    rating: { difficulty: '', enjoyment: '' },
    evidence: [],
    ...overrides,
  };
}

const goals = curriculumFor('Greek');
const statusOf = (history: LessonHistoryEntry[], model = null, goalId = 'el-a1-cafe') =>
  canDoMap({ goals, history, model, now: NOW }).find((item) => item.goal.id === goalId)!;

// ------------------------------------------------------------- can-do map

test('an ability is not started until a lesson on it is completed', () => {
  assert.equal(statusOf([]).status, 'not_started');
  assert.equal(statusOf([entry({ status: 'abandoned' })]).status, 'not_started');
});

test('finishing a lesson is not enough: the task decides', () => {
  assert.equal(statusOf([entry({ taskOverall: 'skipped' })]).status, 'learning');
  assert.equal(statusOf([entry({ taskOverall: 'not_yet' })]).status, 'learning');
  assert.equal(statusOf([entry({ taskOverall: 'partly' })]).status, 'practicing');
});

test('achieved means the task done on one’s own, or achieved twice', () => {
  assert.equal(statusOf([entry({ itemsIndependent: 8 })]).status, 'achieved');
  // Task achieved but most answers needed help: one more independent try.
  assert.equal(statusOf([entry({ itemsIndependent: 5 })]).status, 'practicing');
  assert.equal(
    statusOf([entry({ itemsIndependent: 5 }), entry({ itemsIndependent: 5 })]).status,
    'achieved',
  );
});

test('an achieved ability needs review after 30 days or when its grammar weakens', () => {
  const old = statusOf([entry({ completedAt: daysAgo(40) })]);
  assert.equal(old.status, 'needs_review');
  assert.match(old.reason, /40 days/);

  const weakEvidence: EvidenceItem[] = Array.from({ length: 6 }, (_, i) => ({
    skill: 'grammar',
    grammarId: 'el-thelo',
    word: '',
    knowledge: '',
    exerciseType: 'cloze',
    score: 0,
    at: daysAgo(1 + i / 100),
  }));
  const model = buildLearnerModel({
    history: [entry({ evidence: weakEvidence })],
    languageId: 'greek',
    languageName: 'Greek',
  });
  const weak = canDoMap({ goals, history: [entry()], model, now: NOW }).find(
    (item) => item.goal.id === 'el-a1-cafe',
  )!;
  assert.equal(weak.status, 'needs_review');
  assert.match(weak.reason, /θέλω/);
});

test('level coverage counts achieved abilities per level', () => {
  const items = canDoMap({ goals, history: [entry()], model: null, now: NOW });
  const a1 = levelCoverage(items).find((level) => level.level === 'A1')!;
  assert.equal(a1.achieved, 1);
  assert.equal(a1.total, goals.filter((goal) => goal.level === 'A1').length);
  assert.deepEqual(levelCoverage(items).map((level) => level.level), ['A1', 'A2', 'B1']);
});

// ------------------------------------------------------------- vocabulary

test('each word counts once across cards and lessons, and the levels nest', () => {
  const cards = [
    { term: 'νερό', known: 1, missed: 0, streak: 1, ease: 2.5 }, // recognised
    { term: 'καφές', known: 6, missed: 0, streak: 4, ease: 2.6 }, // recalled (strong)
    { term: 'σπίτι', known: 0, missed: 0, streak: 0, ease: 2.5 }, // unseen
  ];
  const model = buildLearnerModel({
    history: [
      entry({
        evidence: [
          { skill: 'vocabulary', grammarId: '', word: 'Νερό', knowledge: 'active', exerciseType: 'task', score: 1, at: daysAgo(1) },
        ],
      }),
    ],
    languageId: 'greek',
    languageName: 'Greek',
  });
  assert.deepEqual(vocabularyCounts(cards, model), {
    total: 3,
    recognised: 2,
    recalled: 2,
    usedIndependently: 1,
  });
  assert.deepEqual(vocabularyCounts([], null), { total: 0, recognised: 0, recalled: 0, usedIndependently: 0 });
});

// ------------------------------------------------------------- mistakes

test('mistakes are grouped by topic, most frequent first, with the latest example', () => {
  const error = (grammarTopic: string, response: string, correction: string, at: string, errorType = 'grammar' as const) => ({
    errorType, grammarTopic, word: '', response, correction, exerciseType: 'cloze' as const, hintUsed: false, at,
  });
  const groups = frequentMistakes(
    [
      entry({
        errors: [
          error('el-thelo', 'θέλω ένας καφές', 'θέλω έναν καφέ', daysAgo(5)),
          error('el-thelo', 'θέλει', 'θέλω', daysAgo(1)),
          error('', 'νερο', 'νερό', daysAgo(2), 'accent' as never),
          error('', '', 'σπίτι', daysAgo(2)),
        ],
      }),
    ],
    'Greek',
  );
  assert.equal(groups[0].label, 'θέλω / θα ήθελα + noun');
  assert.equal(groups[0].count, 2);
  assert.deepEqual(groups[0].example, { response: 'θέλει', correction: 'θέλω' });
  assert.equal(groups[1].label, 'Accent marks');
  assert.equal(groups.length, 2, '"I don\'t know" gaps are not mistake patterns');
});

// ------------------------------------------------------------- trends

test('weekly trend covers lessons, independence and all practice', () => {
  const weeks = weeklyTrend({
    history: [
      entry({ completedAt: daysAgo(0), itemsTotal: 10, itemsIndependent: 6 }),
      entry({ completedAt: daysAgo(0), itemsTotal: 10, itemsIndependent: 8 }),
      entry({ completedAt: daysAgo(14), itemsTotal: 10, itemsIndependent: 5 }),
      entry({ completedAt: daysAgo(0), status: 'abandoned' }),
    ],
    practiceByDay: { '2026-12-04': 25, '2026-12-01': 5, '2026-11-20': 9 },
    now: NOW,
    weeks: 4,
  });
  assert.equal(weeks.length, 4);
  const current = weeks[3];
  assert.equal(current.weekStart, '2026-11-30');
  assert.equal(current.lessons, 2, 'abandoned lessons are not counted');
  assert.equal(current.independentRate, 0.7);
  assert.equal(current.practice, 30);
  assert.equal(weeks[1].lessons, 1);
  assert.equal(weeks[1].practice, 9);
  assert.equal(weeks[2].independentRate, null, 'no lessons, no rate');
});

// ------------------------------------------------------------- next step

test('the next step follows a clear priority', () => {
  const base = { cardCount: 10, unfinishedLesson: null, dueCards: 0, lessonDoneToday: false, weakWords: 0 };
  assert.equal(nextBestAction({ ...base, cardCount: 0 }).kind, 'add_cards');
  assert.equal(nextBestAction({ ...base, unfinishedLesson: 'Café', dueCards: 4 }).kind, 'resume_lesson');
  assert.equal(nextBestAction({ ...base, dueCards: 4 }).kind, 'review_due');
  assert.equal(nextBestAction(base).kind, 'start_lesson');
  assert.equal(nextBestAction({ ...base, lessonDoneToday: true, weakWords: 3 }).kind, 'strengthen');
  assert.equal(nextBestAction({ ...base, lessonDoneToday: true }).kind, 'done');
});
