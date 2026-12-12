import {
  arrayOf,
  BadRequest,
  BOOLEAN,
  clean,
  cleanLevel,
  cleanList,
  jsonResponse,
  objectSchema,
  oneOf,
  requireFields,
  serveAiFunction,
  STRING,
  STRINGS,
} from '../_shared/aiHandler.ts';

/**
 * Generates the content of one guided lesson.
 *
 * The client's lesson planner has already decided the goal, level, grammar and
 * target words; this function only writes material for that plan. The client
 * validates the result deterministically before showing any of it.
 */

const EXERCISE_TYPES = [
  'multiple_choice',
  'cloze',
  'word_order',
  'translate',
  'error_correction',
  'conjugation',
];

const exerciseSchema = objectSchema({
  type: oneOf(EXERCISE_TYPES),
  instruction: STRING,
  prompt: STRING,
  options: STRINGS,
  answer: STRING,
  alternatives: STRINGS,
  translation: STRING,
  hint: STRING,
  explanation: STRING,
  grammarId: STRING,
  targetWord: STRING,
});

const lessonSchema = objectSchema({
  objective: STRING,
  input: objectSchema({
    kind: oneOf(['dialogue', 'story', 'text']),
    title: STRING,
    lines: arrayOf(
      objectSchema({ speaker: STRING, text: STRING, translation: STRING }),
    ),
    glossary: arrayOf(
      objectSchema({ form: STRING, lemma: STRING, translation: STRING, note: STRING }),
    ),
    questions: arrayOf(
      objectSchema({
        prompt: STRING,
        options: STRINGS,
        answer: STRING,
        explanation: STRING,
      }),
    ),
  }),
  focus: objectSchema({
    grammarId: STRING,
    title: STRING,
    explanation: STRING,
    examples: arrayOf(objectSchema({ text: STRING, translation: STRING })),
  }),
  practice: arrayOf(exerciseSchema),
  // The closing stage is a short story to listen to and read (it replaced the
  // AI role-play, which did not work well as a lesson ending).
  story: objectSchema({
    title: STRING,
    lines: arrayOf(objectSchema({ text: STRING, translation: STRING, paragraphStart: BOOLEAN })),
    glossary: arrayOf(
      objectSchema({ form: STRING, lemma: STRING, translation: STRING, note: STRING }),
    ),
    questions: arrayOf(
      objectSchema({
        prompt: STRING,
        options: STRINGS,
        answer: STRING,
        explanation: STRING,
      }),
    ),
  }),
  newWords: arrayOf(
    objectSchema({
      term: STRING,
      translation: STRING,
      example: STRING,
      exampleTranslation: STRING,
    }),
  ),
});

/** How long the closing story is at each level (agreed with the learner). */
const STORY_LENGTH: Record<string, string> = {
  A1: '5-10 short sentences in one paragraph (about 50-80 words, at most 700 characters)',
  A2: 'one full paragraph of 8-12 sentences (about 90-130 words, at most 1100 characters)',
  B1: 'two paragraphs, 12-18 sentences in all (about 160-220 words, at most 1700 characters)',
  B2: 'two paragraphs, 14-20 sentences in all (about 200-280 words, at most 2100 characters)',
  C1: 'a short essay of 3-4 paragraphs with an opening, development and conclusion (about 280-380 words, at most 2900 characters)',
  C2: 'a short essay of 3-4 paragraphs with an opening, development and conclusion (about 320-420 words, at most 3300 characters)',
};

/** Which words get a glossary entry, so tapping a word nearly always works. */
function glossaryRule(level: string) {
  return level === 'A1' || level === 'A2'
    ? 'one entry for EVERY distinct word, small words included (articles, pronouns, prepositions, particles, conjunctions); for an expression of several words add the expression AND each word on its own'
    : 'one entry for every distinct word except the ~200 most frequent words of the language (keep any frequent word used in an unusual sense); for an expression of several words add the expression AND each word on its own';
}

function system(learning: string, mother: string, level: string, count: number) {
  return [
    `You are an experienced teacher of ${learning} writing ONE short lesson for an adult learner at CEFR ${level} whose mother tongue is ${mother}.`,
    'The lesson plan (goal, grammar points, target words) is decided already. Write content for exactly that plan; do not change the goal.',
    '',
    'General rules:',
    `- Everything the learner reads as an instruction, hint, explanation, note, translation, success criterion or objective is written in ${mother} ONLY, using ${mother} grammar terminology (never ${learning} grammar terms such as "ουσιαστικό"). Quote ${learning} words inside it only where necessary. Lesson material itself is in ${learning}.`,
    `- Write natural, correct, standard ${learning} with full correct orthography (accents included). No transliteration.`,
    '- Keep material at or slightly below the level: short sentences, very common words. Use the target words naturally (inflect them as grammar requires); the known words may be used freely.',
    '',
    'objective: one sentence starting the equivalent of "By the end of this lesson you will be able to".',
    '',
    'input: comprehensible reading. For a roleplay goal write a dialogue of 6-10 short lines between two named speakers in the goal situation; for a writing goal write a short story or text of 5-8 sentences (one sentence per line, speaker empty). At least 90% of words must be target words, known words or extremely common words for the level. Give each line a natural translation.',
    `input.glossary: ${glossaryRule(level)}. form EXACTLY as it appears in the text (same accents, same inflection), its dictionary lemma, translation, and a short grammar note when useful (e.g. case or tense) or empty.`,
    'input.questions: 2-3 comprehension multiple-choice questions about the text, written in the learning language at the learner\'s level, each with 4 options and the answer copied exactly from the options.',
    '',
    'focus: ONE grammar point from the plan, illustrated by the text. Practical explanation of at most 120 words, with 3-4 short examples (with translations). grammarId is the id from the plan.',
    '',
    `practice: exactly ${count} exercises, ordered from easy (recognition) to hard (free production), using at least 4 different types and the target words. Field use per type:`,
    '- multiple_choice: prompt = question or sentence; options = 4 choices; answer = exact copy of the correct option.',
    '- cloze: prompt = target-language sentence with exactly one blank written as ___; answer = the missing word; options = 4 single words: the answer plus 3 distractors that clearly do NOT fit the sentence (a different meaning that makes the sentence nonsense) — never synonyms, never other forms of the answer, never another word that would also be correct. alternatives = empty.',
    '- conjugation: like cloze, but the blank is a verb form; put the infinitive/lemma in brackets after the blank, e.g. "Χθες ___ (πηγαίνω) στη θάλασσα."',
    '- word_order: answer = a correct sentence of 4-8 words; options = exactly the same words, shuffled.',
    `- translate: prompt = a sentence in ${mother}; answer = its natural ${learning} translation; alternatives = other correct translations.`,
    '- error_correction: answer = a short, natural, correct target-language sentence. prompt = the SAME sentence with exactly one typical learner mistake in ONE word related to the grammar point (wrong ending, article, case or form — never a different or invented word, never a changed meaning). options = 4 full sentences: the correct one plus 3 that still contain a mistake (the original one, or another plausible mistake in the same word); every option must differ from the correct sentence only in that one word.',
    `  The learner must be able to tell which option is right WITHOUT guessing: translation = the ${mother} meaning of the correct sentence, precise enough to decide every choice (who speaks to whom, singular or plural, polite or familiar, masculine/feminine/neuter, what "it" refers to, time). instruction (in ${mother}) = one short sentence saying which kind of word has the mistake and the situation, e.g. "There is a mistake in the verb: you are asking two friends to bring the book." The prompt sentence itself must really be wrong for that meaning, and exactly one option may fit it.`,
    'Hints: a hint points to the rule or the kind of word needed (e.g. which case follows the verb, which person the ending must show, what the speaker wants to say). A hint must NEVER contain the answer, any word of the answer in any form, its first letter(s), its length, its sound, or a translation of the missing word. If no such hint is possible, leave it empty.',
    'Multiple choice: put the correct option in a random position, not always first; distractors must be plausible for a learner at this level.',
    `For every exercise: instruction (short, in ${mother}); hint as described above; explanation of why the answer is right; translation = ${mother} meaning of the complete correct sentence; grammarId from the plan or empty; targetWord = the target word practised or empty. Unused fields are empty strings or empty arrays.`,
    '',
    `story: an engaging story connected to the lesson goal and its situation (a different episode from the reading text, e.g. what happened next or to someone else), meant to be listened to and read. Length at ${level}: ${STORY_LENGTH[level] ?? STORY_LENGTH.A1} — reach the full length, do not write less. One sentence per line; paragraphStart = true on the first sentence of each new paragraph after the first, false otherwise. At or slightly below the level, using the target words and the lesson grammar point naturally; a title; a natural ${mother} translation for each line; story.glossary: ${glossaryRule(level)}, form EXACTLY as in the story; and exactly 3 comprehension multiple-choice questions in ${learning} about the story (4 options, answer copied exactly from the options, correct option in a random position), each with a short explanation in ${mother}.`,
    '',
    'newWords: 2-4 useful words or expressions that appear in the reading text or the story but are not target or known words, with an example sentence and its translation.',
  ].join('\n');
}

function adaptiveRules(support: string, focusLabel: string, hasMistakes: boolean) {
  const rules: string[] = ['Adaptation for this learner (decided by the app from their results):'];
  if (support === 'more') {
    rules.push(
      '- Give MORE SUPPORT: a shorter text (5-7 lines) with simpler sentences; mostly guided exercises (multiple choice, cloze, word order); at most two free-production items; a useful non-revealing hint wherever one is possible.',
    );
  } else if (support === 'stretch') {
    rules.push(
      '- STRETCH the learner: a slightly longer text (8-10 lines); at most two recognition items; more free production (translate, error_correction); hints only where really needed.',
    );
  }
  if (focusLabel) {
    rules.push(
      `- This lesson revisits "${focusLabel}", which the learner finds hard: make it the language focus (use its grammarId) and practise it in at least half of the exercises.`,
    );
  }
  if (hasMistakes) {
    rules.push(
      '- recentMistakes lists errors the learner made recently (learnerWrote -> correct). Include 1-2 exercises (error_correction or cloze) that give a fresh chance at the same points with DIFFERENT sentences; do not copy the sentences.',
    );
  }
  return rules.length > 1 ? rules.join('\n') : '';
}

serveAiFunction(async (body, ai, request) => {
  const learningLanguage = clean(body.learningLanguage, 60);
  const motherTongue = clean(body.motherTongue, 60);
  const level = cleanLevel(body.level);
  const goal = (body.goal && typeof body.goal === 'object' ? body.goal : {}) as Record<string, unknown>;
  const canDo = clean(goal.canDo, 200);

  requireFields({ learningLanguage, motherTongue, 'goal.canDo': canDo });

  const grammar = (Array.isArray(goal.grammar) ? goal.grammar : [])
    .map((item) => {
      const point = (item ?? {}) as Record<string, unknown>;
      return { id: clean(point.id, 60), label: clean(point.label, 120) };
    })
    .filter((point) => point.id && point.label)
    .slice(0, 3);
  const targetWords = (Array.isArray(body.targetWords) ? body.targetWords : [])
    .map((item) => {
      const word = (item ?? {}) as Record<string, unknown>;
      return {
        term: clean(word.term, 80),
        translation: clean(word.translation, 120),
        role: clean(word.role, 10),
      };
    })
    .filter((word) => word.term)
    .slice(0, 12);
  const exerciseCount = Math.min(
    10,
    Math.max(5, Number(body.exerciseCount) || 8),
  );

  if (!grammar.length) throw new BadRequest('goal.grammar is required.');

  // Adaptive brief decided by the app's learner model, never by the model.
  const support = ['more', 'stretch'].includes(clean(body.support, 10))
    ? clean(body.support, 10)
    : 'standard';
  const focus = grammar.find((point) => point.id === clean(body.focusGrammarId, 60));
  const recycleErrors = (Array.isArray(body.recycleErrors) ? body.recycleErrors : [])
    .map((item) => {
      const error = (item ?? {}) as Record<string, unknown>;
      return { learnerWrote: clean(error.wrong, 160), correct: clean(error.correct, 160) };
    })
    .filter((error) => error.learnerWrote && error.correct)
    .slice(0, 4);

  const lesson = await ai.structured<Record<string, unknown>>({
    name: 'guided_lesson',
    schema: lessonSchema,
    system: [
      system(learningLanguage, motherTongue, level, exerciseCount),
      adaptiveRules(support, focus?.label ?? '', recycleErrors.length > 0),
    ].filter(Boolean).join('\n\n'),
    user: {
      goal: {
        canDo,
        topic: clean(goal.topic, 80),
        scenario: clean(goal.scenario, 300),
        taskKind: clean(goal.taskKind, 10) === 'writing' ? 'writing' : 'roleplay',
      },
      grammarPoints: grammar,
      targetWords,
      knownWords: cleanList(body.knownTerms, 60, 80),
      ...(focus ? { focusGrammar: focus } : {}),
      ...(recycleErrors.length ? { recentMistakes: recycleErrors } : {}),
      interests: cleanList(body.interests, 6, 60),
    },
    // Well above a typical generation, still under the Edge Function limit.
    timeoutMs: 110_000,
  });

  return jsonResponse({ lesson }, 200, request);
});
