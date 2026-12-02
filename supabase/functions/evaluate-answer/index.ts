import {
  clean,
  cleanList,
  jsonResponse,
  objectSchema,
  oneOf,
  requireFields,
  serveAiFunction,
  STRING,
} from '../_shared/aiHandler.ts';

/**
 * Judges a free-form lesson answer that did not match the reference exactly.
 * Returns a category rather than right/wrong, plus short structured feedback,
 * so the app can be fair to valid alternatives and store what kind of mistake
 * it was. The client only calls this after its own local checks.
 */

const VERDICTS = [
  'correct',
  'correct_alternative',
  'minor_spelling',
  'unnatural',
  'grammar_error',
  'wrong_word',
  'incorrect',
];

const ERROR_TYPES = [
  'none',
  'spelling',
  'accent',
  'grammar',
  'vocabulary',
  'word_order',
  'meaning',
  'other',
];

const schema = objectSchema({
  verdict: oneOf(VERDICTS),
  whatWasGood: STRING,
  whatToFix: STRING,
  why: STRING,
  betterVersion: STRING,
  errorType: oneOf(ERROR_TYPES),
  grammarTopic: STRING,
  nudge: STRING,
});

serveAiFunction(async (body, ai, request) => {
  const exerciseType = clean(body.exerciseType, 30);
  const prompt = clean(body.prompt, 400);
  const response = clean(body.response, 400);
  const referenceAnswer = clean(body.referenceAnswer, 400);
  const learningLanguage = clean(body.learningLanguage, 60);
  const motherTongue = clean(body.motherTongue, 60);

  requireFields({
    exerciseType,
    prompt,
    response,
    referenceAnswer,
    learningLanguage,
    motherTongue,
  });

  const result = await ai.structured<Record<string, string>>({
    name: 'answer_evaluation',
    schema,
    system: [
      `You check one answer from a ${learningLanguage} lesson for a learner whose mother tongue is ${motherTongue}.`,
      'The reference answer is ONE valid answer, not the only one. Judge whether the learner answer is a correct, natural way to do what the exercise asks.',
      'Verdicts:',
      '- correct: right and natural (differences only in punctuation or capitals).',
      '- correct_alternative: different wording, fully correct and natural.',
      '- minor_spelling: right words and grammar with a small spelling or accent slip.',
      '- unnatural: understandable and grammatical, but a native speaker would not say it that way.',
      '- grammar_error: right idea and words, wrong grammar (ending, agreement, tense, case, article).',
      '- wrong_word: grammar fine but a word with the wrong meaning or register.',
      '- incorrect: does not do what the exercise asks, or the meaning is wrong.',
      'Policy by exercise: in "translate" the meaning must be preserved (negation, person, number and tense matter); in "error_correction" the specific error must be fixed and nothing new broken; in "cloze" and "conjugation" judge only the filled-in part.',
      `Feedback in ${motherTongue}, one short sentence per field, friendly and adult (no exaggerated praise): whatWasGood (what the learner got right, empty if nothing), whatToFix (empty if correct), why (the rule, briefly; empty if correct), betterVersion (the corrected or more natural ${learningLanguage} sentence; empty if already correct).`,
      'errorType: the main mistake category, or none. grammarTopic: the grammar point concerned (short English label, e.g. "past tense", "gender agreement"), or empty.',
      `nudge: shown INSTEAD of the other fields when the learner gets a second try. One short sentence in ${motherTongue} that tells them WHERE to look (e.g. "check the ending of the verb", "which case comes after this verb?", "the meaning of the second word changed") WITHOUT giving the corrected form, any corrected word, a letter or ending of it, or the answer. Empty if correct.`,
      `Write every field except betterVersion in ${motherTongue} only, using ${motherTongue} grammar terminology; never answer in ${learningLanguage}. If the learner answered in the wrong language (e.g. translated instead of correcting), say so in whatToFix.`,
    ].join('\n'),
    user: {
      exerciseType,
      instruction: clean(body.instruction, 200),
      prompt,
      learnerAnswer: response,
      referenceAnswer,
      otherAcceptedAnswers: cleanList(body.alternatives, 6, 300),
      lessonGrammarFocus: clean(body.grammarFocus, 120),
    },
    timeoutMs: 30_000,
  });

  return jsonResponse(result, 200, request);
});
