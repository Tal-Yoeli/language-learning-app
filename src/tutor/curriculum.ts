import type { CefrLevel, CurriculumGoal } from './types.ts';

/**
 * Curriculum data: communicative goals ordered within each level, each tied to
 * the grammar it needs. This is data, not logic, so adding a language is a
 * matter of adding a list. Languages without their own list use the generic
 * one, whose grammar labels are language-neutral.
 *
 * Phase 1 covers A1–B1. Higher levels arrive with the full CEFR curriculum
 * (Phase 5).
 */

const GREEK: CurriculumGoal[] = [
  {
    id: 'el-a1-introduce',
    level: 'A1',
    canDo: 'Introduce yourself and ask someone about themselves',
    topic: 'meeting people',
    grammar: [
      { id: 'el-verb-eimai', label: 'είμαι (to be) in the present' },
      { id: 'el-questions', label: 'Asking questions (πώς, πού, τι)' },
    ],
    taskKind: 'roleplay',
    scenario: 'You meet a new neighbour in your building in Athens.',
  },
  {
    id: 'el-a1-cafe',
    level: 'A1',
    canDo: 'Order food and drinks in a café',
    topic: 'food and drink',
    grammar: [
      { id: 'el-thelo', label: 'θέλω / θα ήθελα + noun' },
      { id: 'el-articles-gender', label: 'Articles and gender (ο, η, το)' },
    ],
    taskKind: 'roleplay',
    scenario: 'You are at a café in Thessaloniki and the waiter comes over.',
  },
  {
    id: 'el-a1-family',
    level: 'A1',
    canDo: 'Describe your family',
    topic: 'family',
    grammar: [
      { id: 'el-possessives', label: 'Possessives (μου, σου, του, της)' },
      { id: 'el-verb-echo', label: 'έχω (to have) in the present' },
    ],
    taskKind: 'writing',
    scenario: 'Write a short message to a Greek friend describing your family.',
  },
  {
    id: 'el-a1-routine',
    level: 'A1',
    canDo: 'Describe your daily routine',
    topic: 'daily life',
    grammar: [
      { id: 'el-present-omega', label: 'Present tense of -ω verbs' },
      { id: 'el-time-expressions', label: 'Time expressions (το πρωί, στις 8)' },
    ],
    taskKind: 'writing',
    scenario: 'Describe a normal weekday for you.',
  },
  {
    id: 'el-a1-directions',
    level: 'A1',
    canDo: 'Ask how to get somewhere and understand simple directions',
    topic: 'the city',
    grammar: [
      { id: 'el-prepositions-se', label: 'σε + article (στο, στη, στον)' },
      { id: 'el-pou-einai', label: 'Πού είναι…; and location words' },
    ],
    taskKind: 'roleplay',
    scenario: 'You are lost in Plaka and ask a local how to reach the metro.',
  },
  {
    id: 'el-a1-shopping',
    level: 'A1',
    canDo: 'Buy things in a shop and ask about prices',
    topic: 'shopping',
    grammar: [
      { id: 'el-numbers-prices', label: 'Numbers and prices' },
      { id: 'el-plural-nouns', label: 'Singular and plural nouns' },
    ],
    taskKind: 'roleplay',
    scenario: 'You are buying fruit and vegetables at a laiki market.',
  },
  {
    id: 'el-a2-yesterday',
    level: 'A2',
    canDo: 'Say what you did yesterday',
    topic: 'past events',
    grammar: [
      { id: 'el-aorist', label: 'Simple past (αόριστος) of common verbs' },
      { id: 'el-time-past', label: 'χθες, την περασμένη εβδομάδα' },
    ],
    taskKind: 'writing',
    scenario: 'Write five sentences about what you did yesterday.',
  },
  {
    id: 'el-a2-weekend',
    level: 'A2',
    canDo: 'Talk about your plans for the weekend',
    topic: 'plans',
    grammar: [
      { id: 'el-future-tha', label: 'Future with θα' },
      { id: 'el-na-clauses', label: 'θέλω να / πρέπει να' },
    ],
    taskKind: 'roleplay',
    scenario: 'A Greek friend asks what you are doing this weekend.',
  },
  {
    id: 'el-a2-restaurant',
    level: 'A2',
    canDo: 'Order a meal, ask about dishes and pay at a restaurant',
    topic: 'restaurants',
    grammar: [
      { id: 'el-polite-requests', label: 'Polite requests (θα μπορούσα…)' },
      { id: 'el-object-pronouns', label: 'Object pronouns (το, τη, τα)' },
    ],
    taskKind: 'roleplay',
    scenario: 'Dinner at a taverna; you order, ask a question and pay.',
  },
  {
    id: 'el-a2-experience',
    level: 'A2',
    canDo: 'Tell someone about a trip or experience you had',
    topic: 'travel',
    grammar: [
      { id: 'el-aorist', label: 'Simple past (αόριστος)' },
      { id: 'el-imperfect', label: 'Past continuous (παρατατικός) for background' },
    ],
    taskKind: 'roleplay',
    scenario: 'A colleague asks about your last holiday.',
  },
  {
    id: 'el-a2-describe',
    level: 'A2',
    canDo: 'Describe people and places',
    topic: 'descriptions',
    grammar: [
      { id: 'el-adjective-agreement', label: 'Adjective agreement' },
      { id: 'el-comparatives', label: 'Comparatives (πιο… από)' },
    ],
    taskKind: 'writing',
    scenario: 'Describe your favourite place and the people you go there with.',
  },
  {
    id: 'el-b1-opinion',
    level: 'B1',
    canDo: 'Give and justify your opinion on a familiar topic',
    topic: 'opinions',
    grammar: [
      { id: 'el-opinion-phrases', label: 'Νομίζω ότι / κατά τη γνώμη μου' },
      { id: 'el-connectors', label: 'Connectors (γιατί, όμως, επομένως)' },
    ],
    taskKind: 'roleplay',
    scenario: 'A friend asks whether it is better to live in a city or a village.',
  },
  {
    id: 'el-b1-work',
    level: 'B1',
    canDo: 'Handle a simple work conversation',
    topic: 'work',
    grammar: [
      { id: 'el-formal-you', label: 'Formal address (εσείς)' },
      { id: 'el-subjunctive', label: 'να + subjunctive' },
    ],
    taskKind: 'roleplay',
    scenario: 'You arrange a meeting with a Greek business partner.',
  },
];

const GENERIC: CurriculumGoal[] = [
  {
    id: 'gen-a1-introduce',
    level: 'A1',
    canDo: 'Introduce yourself and ask someone about themselves',
    topic: 'meeting people',
    grammar: [
      { id: 'gen-to-be', label: 'The verb "to be" in the present' },
      { id: 'gen-questions', label: 'Basic question words' },
    ],
    taskKind: 'roleplay',
    scenario: 'You meet a new neighbour.',
  },
  {
    id: 'gen-a1-cafe',
    level: 'A1',
    canDo: 'Order food and drinks in a café',
    topic: 'food and drink',
    grammar: [
      { id: 'gen-want', label: '"I would like" + noun' },
      { id: 'gen-articles', label: 'Articles and gender' },
    ],
    taskKind: 'roleplay',
    scenario: 'You are at a café and the waiter comes over.',
  },
  {
    id: 'gen-a1-family',
    level: 'A1',
    canDo: 'Describe your family',
    topic: 'family',
    grammar: [
      { id: 'gen-possessives', label: 'Possessives' },
      { id: 'gen-to-have', label: 'The verb "to have"' },
    ],
    taskKind: 'writing',
    scenario: 'Write a short message to a friend describing your family.',
  },
  {
    id: 'gen-a1-routine',
    level: 'A1',
    canDo: 'Describe your daily routine',
    topic: 'daily life',
    grammar: [
      { id: 'gen-present', label: 'Present tense of regular verbs' },
      { id: 'gen-time', label: 'Telling the time' },
    ],
    taskKind: 'writing',
    scenario: 'Describe a normal weekday for you.',
  },
  {
    id: 'gen-a1-directions',
    level: 'A1',
    canDo: 'Ask how to get somewhere and understand simple directions',
    topic: 'the city',
    grammar: [
      { id: 'gen-prepositions', label: 'Prepositions of place' },
      { id: 'gen-imperative', label: 'Simple instructions (imperative)' },
    ],
    taskKind: 'roleplay',
    scenario: 'You are lost and ask a local how to reach the station.',
  },
  {
    id: 'gen-a2-yesterday',
    level: 'A2',
    canDo: 'Say what you did yesterday',
    topic: 'past events',
    grammar: [
      { id: 'gen-past', label: 'Simple past of common verbs' },
      { id: 'gen-time-past', label: 'Past time expressions' },
    ],
    taskKind: 'writing',
    scenario: 'Write five sentences about what you did yesterday.',
  },
  {
    id: 'gen-a2-weekend',
    level: 'A2',
    canDo: 'Talk about your plans for the weekend',
    topic: 'plans',
    grammar: [
      { id: 'gen-future', label: 'Future forms' },
      { id: 'gen-modals', label: 'Want to / have to' },
    ],
    taskKind: 'roleplay',
    scenario: 'A friend asks what you are doing this weekend.',
  },
  {
    id: 'gen-a2-experience',
    level: 'A2',
    canDo: 'Tell someone about a trip or experience you had',
    topic: 'travel',
    grammar: [
      { id: 'gen-past', label: 'Simple past' },
      { id: 'gen-sequencing', label: 'Sequencing words (first, then, after)' },
    ],
    taskKind: 'roleplay',
    scenario: 'A colleague asks about your last holiday.',
  },
  {
    id: 'gen-b1-opinion',
    level: 'B1',
    canDo: 'Give and justify your opinion on a familiar topic',
    topic: 'opinions',
    grammar: [
      { id: 'gen-opinion', label: 'Opinion phrases' },
      { id: 'gen-connectors', label: 'Connectors (because, however, so)' },
    ],
    taskKind: 'roleplay',
    scenario: 'A friend asks whether it is better to live in a city or a village.',
  },
];

export function curriculumFor(languageName: string): CurriculumGoal[] {
  return languageName.trim().toLowerCase().includes('greek') ? GREEK : GENERIC;
}

const LEVEL_ORDER: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function levelIndex(level: CefrLevel) {
  return LEVEL_ORDER.indexOf(level);
}

/**
 * Goals usable at a level: that level's own goals first, then easier ones as
 * review. Never harder ones. If a curriculum has nothing at the level (e.g. B2
 * before Phase 5), the highest available level is used instead.
 */
export function goalsForLevel(goals: CurriculumGoal[], level: CefrLevel) {
  const target = levelIndex(level);
  const available = goals.filter((goal) => levelIndex(goal.level) <= target);
  if (!available.length) return goals.slice();

  const highest = Math.max(...available.map((goal) => levelIndex(goal.level)));
  return [
    ...available.filter((goal) => levelIndex(goal.level) === highest),
    ...available.filter((goal) => levelIndex(goal.level) < highest),
  ];
}
