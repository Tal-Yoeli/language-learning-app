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
 * The real-life task of a lesson: either one tutor turn of a role-play, or the
 * feedback on the finished conversation / piece of writing.
 *
 * Built as a general "tutor conversation" so the free AI chat planned for
 * Phase 4 can reuse it instead of growing a second chat stack.
 */

const MAX_TURNS = 24;
/** Learner turns after which the role-play should wind down. */
const TARGET_LEARNER_TURNS = 6;
/** A role-play that ends after one exchange practises almost nothing. */
const MIN_LEARNER_TURNS = 3;

const turnSchema = objectSchema({
  reply: STRING,
  replyTranslation: STRING,
  correction: STRING,
  done: BOOLEAN,
});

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

const feedbackSchema = objectSchema({
  overall: oneOf(['achieved', 'partly', 'not_yet']),
  summary: STRING,
  usedWell: STRINGS,
  corrections: arrayOf(
    objectSchema({
      original: STRING,
      corrected: STRING,
      explanation: STRING,
      errorType: oneOf(ERROR_TYPES),
      grammarTopic: STRING,
    }),
  ),
  criteriaMet: { type: 'array', items: BOOLEAN },
});

serveAiFunction(async (body, ai, request) => {
  const mode = clean(body.mode, 10);
  const learningLanguage = clean(body.learningLanguage, 60);
  const motherTongue = clean(body.motherTongue, 60);
  const level = cleanLevel(body.level);
  const instructions = clean(body.instructions, 600);

  requireFields({ mode, learningLanguage, motherTongue, instructions });
  if (mode !== 'turn' && mode !== 'feedback') {
    throw new BadRequest('mode must be "turn" or "feedback".');
  }

  const transcript = (Array.isArray(body.transcript) ? body.transcript : [])
    .map((item) => {
      const turn = (item ?? {}) as Record<string, unknown>;
      return {
        role: clean(turn.role, 10) === 'tutor' ? 'tutor' : 'learner',
        text: clean(turn.text, 600),
      };
    })
    .filter((turn) => turn.text)
    .slice(-MAX_TURNS);

  if (!transcript.some((turn) => turn.role === 'learner')) {
    throw new BadRequest('The transcript has no learner message yet.');
  }

  const context = {
    taskKind: clean(body.taskKind, 10) === 'writing' ? 'writing' : 'roleplay',
    scenario: clean(body.scenario, 300),
    instructions,
    yourRole: clean(body.aiRole, 200),
    lessonGrammar: cleanList(body.grammar, 3, 120),
    lessonWords: cleanList(body.targetWords, 12, 80),
    successCriteria: cleanList(body.successCriteria, 4, 200),
    transcript,
  };

  if (mode === 'turn') {
    const learnerTurns = transcript.filter((turn) => turn.role === 'learner').length;
    const result = await ai.structured<Record<string, unknown>>({
      name: 'tutor_turn',
      schema: turnSchema,
      system: [
        `You are role-playing with a learner of ${learningLanguage} at CEFR ${level} (mother tongue ${motherTongue}). Stay in your role: ${context.yourRole || 'a friendly local'}.`,
        `Reply in ${learningLanguage} with 1-2 short sentences at the learner's level, keep the conversation moving, and ask a question that invites the learner to use the lesson grammar and words.`,
        `replyTranslation: your reply translated into ${motherTongue}.`,
        `correction: do NOT correct every mistake. Only when the learner's last message has an error that blocks understanding, or an error in the lesson's grammar point, give ONE short correction in ${motherTongue} quoting the corrected ${learningLanguage} phrase. Otherwise empty string.`,
        `done: false until the learner has had at least ${MIN_LEARNER_TURNS} turns. After that, true when the situation has reached a natural end or the learner has had ${TARGET_LEARNER_TURNS} turns; then make your reply a natural closing line. While not done, always end with a question or prompt so the learner knows what to say next.`,
        `The learner has had ${learnerTurns} turn(s) so far.`,
      ].join('\n'),
      user: context,
      // Reasoning models occasionally need well over 30 s for a short turn.
      timeoutMs: 55_000,
    });
    return jsonResponse(result, 200, request);
  }

  const result = await ai.structured<Record<string, unknown>>({
    name: 'task_feedback',
    schema: feedbackSchema,
    system: [
      `You give feedback to a learner of ${learningLanguage} at CEFR ${level} (mother tongue ${motherTongue}) on a real-life task they just did (${context.taskKind}). Judge only the learner's messages.`,
      `Write everything except quoted ${learningLanguage} in ${motherTongue}. Be specific, warm and adult; no exaggerated praise.`,
      'overall: achieved if the learner completed the task and met most criteria independently; partly if they communicated but missed criteria or needed much help; not_yet otherwise.',
      'summary: 1-2 sentences.',
      `usedWell: 1-4 ${learningLanguage} words or structures the learner used correctly (quote them).`,
      'corrections: at most 4, the most important first (errors that block meaning, then errors in the lesson grammar). original = the learner\'s phrase, corrected = fixed phrase, explanation = one short sentence, errorType, grammarTopic (short English label or empty). Ignore trivial slips.',
      'criteriaMet: one boolean per success criterion, in the same order.',
    ].join('\n'),
    user: context,
    timeoutMs: 75_000,
  });
  return jsonResponse(result, 200, request);
});
