import { normalizeAnswer } from '../lib/learning.ts';
import { looksLikeLanguage, revealsAnswer } from './language.ts';
import {
  EXERCISE_TYPES,
  type DialogueLine,
  type Exercise,
  type ExerciseType,
  type GlossEntry,
  type LessonInput,
  type LessonContent,
  type LessonTask,
  type NewWord,
  type TargetWord,
} from './types.ts';

/**
 * Deterministic checks on AI-generated lesson content. The model's output is
 * treated as untrusted JSON: every field is coerced, broken exercises are
 * dropped rather than shown, and the lesson is rejected only when too little
 * survives to teach with.
 *
 * This checks structure and answerability. It cannot prove the target-language
 * text is grammatical; that limit is accepted (see DEVELOPMENT_PLAN.md R7) and
 * the learner can always override a verdict.
 */

export const LIMITS = {
  minLines: 2,
  maxLines: 16,
  maxLineChars: 400,
  minQuestions: 1,
  maxQuestions: 5,
  minPractice: 3,
  maxPractice: 12,
  /** Glossaries cover (nearly) every word, so long stories need many. */
  maxGlossary: 250,
  maxNewWords: 6,
  maxCriteria: 4,
  minStoryLines: 4,
  /** A C1 story is a short essay of several paragraphs, one sentence a line. */
  maxStoryLines: 40,
  /** Kept under the voice function's 4,000-character limit with margin. */
  maxStoryChars: 3600,
  maxStoryQuestions: 4,
};

export const BLANK = '___';

export type ValidationResult = {
  content: LessonContent | null;
  objective: string;
  issues: string[];
};

function str(value: unknown, max = 600) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function strList(value: unknown, max = 300) {
  return arr(value)
    .map((item) => str(item, max))
    .filter(Boolean);
}

export function tokenize(sentence: string) {
  return sentence.split(/\s+/).filter(Boolean);
}

/** Collapses any run of underscores into a single canonical blank. */
export function normalizeBlank(prompt: string) {
  return prompt.replace(/_{2,}/g, BLANK);
}

function countBlanks(prompt: string) {
  return prompt.split(BLANK).length - 1;
}

function sameTokens(a: string[], b: string[]) {
  const left = a.map(normalizeAnswer).filter(Boolean).sort();
  const right = b.map(normalizeAnswer).filter(Boolean).sort();
  return left.length === right.length && left.every((t, i) => t === right[i]);
}

/**
 * Word-order tiles must never already be in the right order, or the exercise
 * answers itself. Rotating by one is enough and keeps this deterministic.
 */
/**
 * Options for a fill-in-the-blank: the generated ones, or — for lessons made
 * before cloze became a choice — the answer plus up to three other words from
 * the lesson that are not forms of the answer. Order is decided on screen.
 */
export function clozeOptions(
  exercise: Pick<Exercise, 'answer' | 'options'>,
  lessonWords: string[],
  pick: (candidates: string[]) => string[],
) {
  if (exercise.options.length >= 3) return exercise.options;
  const answer = normalizeAnswer(exercise.answer);
  const stem = answer.slice(0, Math.max(3, answer.length - 2));
  const candidates = Array.from(
    new Map(
      lessonWords
        .map((word) => [normalizeAnswer(word), word.trim()] as const)
        .filter(([key]) => key && key !== answer && !key.startsWith(stem) && !key.includes(' ')),
    ).values(),
  );
  return [exercise.answer, ...pick(candidates).slice(0, 3)];
}

function words(text: string) {
  return normalizeAnswer(text).split(' ').filter(Boolean);
}

/** Words of `a` left over after removing those also in `b` (as multisets). */
function leftover(a: string[], b: string[]) {
  const rest = [...b];
  return a.filter((word) => {
    const index = rest.indexOf(word);
    if (index < 0) return true;
    rest.splice(index, 1);
    return false;
  });
}

function sameStem(a: string, b: string) {
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared += 1;
  return shared >= Math.max(1, Math.min(3, Math.min(a.length, b.length) - 1));
}

/**
 * Whether a "wrong" sentence is a realistic learner mistake in the right one:
 * at most two words in a wrong form (each sharing a stem with a correct word:
 * ένας/έναν, καφές/καφέ), plus at most one missing or extra short word such
 * as an article. Word-order mistakes (no changed words) also count.
 */
export function isRealisticMistake(wrong: string, right: string) {
  const wrongWords = words(wrong);
  const rightWords = words(right);
  const onlyWrong = leftover(wrongWords, rightWords);
  const onlyRight = leftover(rightWords, wrongWords);
  if (!onlyWrong.length && !onlyRight.length) return wrongWords.join(' ') !== rightWords.join(' ');

  const unmatchedRight = [...onlyRight];
  let forms = 0;
  let extras = 0;
  for (const word of onlyWrong) {
    const match = unmatchedRight.findIndex((candidate) => sameStem(word, candidate));
    if (match >= 0) {
      unmatchedRight.splice(match, 1);
      forms += 1;
    } else if (word.length <= 3) {
      extras += 1;
    } else {
      return false;
    }
  }
  const missing = unmatchedRight.length;
  return forms <= 2 && extras + missing <= 1;
}

export function scrambleTokens(tokens: string[]) {
  if (tokens.length < 2) return tokens.slice();
  const rotated = [...tokens.slice(1), tokens[0]];
  return rotated.join(' ') === tokens.join(' ') ? tokens.slice().reverse() : rotated;
}

/** Returns the cleaned exercise, or a reason it cannot be used. */
export function validateExercise(
  raw: unknown,
  id: string,
  forcedType?: ExerciseType,
): Exercise | string {
  const source = obj(raw);
  const type = (forcedType ?? str(source.type)) as ExerciseType;

  if (!EXERCISE_TYPES.includes(type)) return `unknown type "${type}"`;

  const exercise: Exercise = {
    id,
    type,
    instruction: str(source.instruction, 200),
    prompt: str(source.prompt, 300),
    options: strList(source.options, 120).slice(0, 12),
    answer: str(source.answer, 300),
    alternatives: strList(source.alternatives, 300).slice(0, 6),
    translation: str(source.translation, 300),
    hint: str(source.hint, 200),
    explanation: str(source.explanation, 400),
    grammarId: str(source.grammarId, 80),
    targetWord: str(source.targetWord, 80),
  };

  if (!exercise.answer) return 'missing answer';

  // A hint that contains the answer turns recall into copying: drop it.
  if (exercise.hint && revealsAnswer(exercise.hint, [exercise.answer, ...exercise.alternatives])) {
    exercise.hint = '';
  }

  switch (type) {
    case 'multiple_choice': {
      if (!exercise.prompt) return 'missing prompt';
      const unique = Array.from(
        new Map(
          exercise.options.map((option) => [normalizeAnswer(option), option]),
        ).values(),
      );
      if (unique.length < 2 || unique.length > 5) return 'needs 2–5 options';
      const match = unique.find(
        (option) => normalizeAnswer(option) === normalizeAnswer(exercise.answer),
      );
      if (!match) return 'answer is not one of the options';
      return { ...exercise, options: unique, answer: match, alternatives: [] };
    }
    case 'cloze': {
      const prompt = normalizeBlank(exercise.prompt);
      if (countBlanks(prompt) !== 1) return 'needs exactly one blank';
      // A cloze is answered by choosing a word. Keep distinct options, make
      // sure the answer is among them; too few options and the screen fills
      // in distractors from the lesson's own words (see clozeOptions).
      // First occurrence wins, so the answer keeps its exact spelling.
      const seen = new Set<string>();
      const unique = [exercise.answer, ...exercise.options]
        .filter((option) => {
          const key = normalizeAnswer(option);
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 5);
      return { ...exercise, prompt, options: unique.length >= 3 ? unique : [], alternatives: [] };
    }
    case 'conjugation': {
      const prompt = normalizeBlank(exercise.prompt);
      if (countBlanks(prompt) !== 1) return 'needs exactly one blank';
      return { ...exercise, prompt, options: [] };
    }
    case 'word_order': {
      const answerTokens = tokenize(exercise.answer);
      if (answerTokens.length < 3) return 'sentence too short to reorder';
      const tiles = exercise.options.length
        ? exercise.options
        : answerTokens;
      if (!sameTokens(tiles, answerTokens)) return 'tiles do not match answer';
      const ordered =
        tiles.join(' ') === answerTokens.join(' ')
          ? scrambleTokens(tiles)
          : tiles;
      return { ...exercise, options: ordered, alternatives: [] };
    }
    case 'translate': {
      if (!exercise.prompt) return 'missing prompt';
      return { ...exercise, options: [] };
    }
    case 'error_correction': {
      if (!exercise.prompt) return 'missing prompt';
      if (normalizeAnswer(exercise.prompt) === normalizeAnswer(exercise.answer)) {
        return 'the "wrong" sentence equals the correction';
      }
      // The mistake must be a wrong *form* of the right words (ένας καφές for
      // έναν καφέ), not a different sentence ("πιος" for "από εδώ").
      if (!isRealisticMistake(exercise.prompt, exercise.answer)) {
        return 'the mistake is not a wrong form of the correct words';
      }
      // Answered by choosing the corrected sentence. First occurrence wins so
      // the answer keeps its exact spelling; too few options -> typed answer.
      const seen = new Set<string>();
      const options = [exercise.answer, ...exercise.options]
        .filter((option) => {
          const key = normalizeAnswer(option);
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 5);
      return { ...exercise, options: options.length >= 3 ? options : [] };
    }
  }
}

/**
 * Share of target words that occur in the text. Single words also match by
 * stem so inflected forms (νερό → νερού) count; multi-word phrases must
 * appear as a whole.
 */
export function targetCoverage(text: string, targets: TargetWord[]) {
  if (!targets.length) return 1;
  const normalized = ` ${normalizeAnswer(text)} `;
  const tokens = normalized.split(' ').filter(Boolean);

  const found = targets.filter((target) => {
    const term = normalizeAnswer(target.term);
    if (!term) return false;
    if (normalized.includes(` ${term} `)) return true;
    if (term.includes(' ') || term.length < 4) return false;
    const stem = term.slice(0, Math.max(3, term.length - 2));
    return tokens.some((token) => token.startsWith(stem));
  });

  return found.length / targets.length;
}

export type LessonLanguages = { motherTongue: string; learningLanguage: string };

export function validateLessonContent(
  raw: unknown,
  targets: TargetWord[],
  languages?: LessonLanguages,
): ValidationResult {
  const result = buildLessonContent(raw, targets);
  if (!languages || !result.content) return result;
  return enforceMotherTongue(result, languages);
}

/**
 * Everything the learner reads as guidance must be in their mother tongue.
 * Models sometimes slip into the target language (a Greek explanation for a
 * Hebrew speaker); such fields are blanked rather than shown. If the grammar
 * explanation or the task instructions are lost this way, the lesson is
 * rejected so it gets regenerated.
 */
function enforceMotherTongue(
  result: ValidationResult,
  { motherTongue, learningLanguage }: LessonLanguages,
): ValidationResult {
  const issues = [...result.issues];
  let blanked = 0;
  const native = (text: string) => {
    if (!text || looksLikeLanguage(text, motherTongue, learningLanguage)) return text;
    blanked += 1;
    return '';
  };
  const content = result.content!;
  const exercise = (item: Exercise): Exercise => ({
    ...item,
    instruction: native(item.instruction),
    hint: native(item.hint),
    explanation: native(item.explanation),
    translation: native(item.translation),
  });

  const localized: LessonContent = {
    ...content,
    input: {
      ...content.input,
      lines: content.input.lines.map((line) => ({ ...line, translation: native(line.translation) })),
      glossary: content.input.glossary
        .map((entry) => ({ ...entry, translation: native(entry.translation), note: native(entry.note) }))
        .filter((entry) => entry.translation),
      // Comprehension questions are in the target language on purpose; only
      // their explanations are guidance.
      questions: content.input.questions.map((question) => ({
        ...question,
        explanation: native(question.explanation),
        hint: native(question.hint),
      })),
    },
    focus: {
      ...content.focus,
      explanation: native(content.focus.explanation),
      examples: content.focus.examples.map((example) => ({
        ...example,
        translation: native(example.translation),
      })),
    },
    practice: content.practice.map(exercise),
    task: content.task
      ? {
          ...content.task,
          instructions: native(content.task.instructions),
          openerTranslation: native(content.task.openerTranslation),
          successCriteria: content.task.successCriteria.map(native).filter(Boolean),
        }
      : undefined,
    story: content.story
      ? {
          ...content.story,
          lines: content.story.lines.map((line) => ({ ...line, translation: native(line.translation) })),
          glossary: content.story.glossary
            .map((entry) => ({ ...entry, translation: native(entry.translation), note: native(entry.note) }))
            .filter((entry) => entry.translation),
          questions: content.story.questions.map((question) => ({
            ...question,
            explanation: native(question.explanation),
            hint: native(question.hint),
          })),
        }
      : undefined,
    newWords: content.newWords.filter((word) => native(word.translation)),
  };

  if (blanked) issues.push(`${blanked} field(s) were not in ${motherTongue} and were removed`);
  const hasClosing = Boolean(localized.story) || Boolean(localized.task?.instructions);
  const fatal = !localized.focus.explanation || !hasClosing;
  if (!localized.focus.explanation) issues.push(`grammar explanation was not in ${motherTongue}`);
  if (!hasClosing) issues.push(`task instructions were not in ${motherTongue}`);

  return {
    objective: native(result.objective),
    issues,
    content: fatal ? null : localized,
  };
}

function buildLessonContent(
  raw: unknown,
  targets: TargetWord[],
): ValidationResult {
  const issues: string[] = [];
  const source = obj(raw);
  const input = obj(source.input);
  const focus = obj(source.focus);
  const task = obj(source.task);

  const lines: DialogueLine[] = arr(input.lines)
    .map((line) => {
      const item = obj(line);
      return {
        speaker: str(item.speaker, 40),
        text: str(item.text, LIMITS.maxLineChars),
        translation: str(item.translation, LIMITS.maxLineChars),
      };
    })
    .filter((line) => line.text)
    .slice(0, LIMITS.maxLines);

  const fullText = lines.map((line) => line.text).join(' ');
  const normalizedText = ` ${normalizeAnswer(fullText)} `;

  const glossary: GlossEntry[] = arr(input.glossary)
    .map((entry) => {
      const item = obj(entry);
      return {
        form: str(item.form, 80),
        lemma: str(item.lemma, 80),
        translation: str(item.translation, 160),
        note: str(item.note, 200),
      };
    })
    // A gloss for a word that is not in the text can never be tapped.
    .filter(
      (entry) =>
        entry.form &&
        entry.translation &&
        normalizedText.includes(` ${normalizeAnswer(entry.form)} `),
    )
    .slice(0, LIMITS.maxGlossary);

  const questions = collect(
    arr(input.questions).slice(0, LIMITS.maxQuestions),
    'question',
    'multiple_choice',
    issues,
  );
  const practice = collect(
    arr(source.practice).slice(0, LIMITS.maxPractice),
    'practice',
    undefined,
    issues,
  );

  const lessonTask: LessonTask = {
    kind: str(task.kind) === 'writing' ? 'writing' : 'roleplay',
    instructions: str(task.instructions, 500),
    aiRole: str(task.aiRole, 200),
    opener: str(task.opener, 300),
    openerTranslation: str(task.openerTranslation, 300),
    successCriteria: strList(task.successCriteria, 200).slice(
      0,
      LIMITS.maxCriteria,
    ),
  };

  const newWords: NewWord[] = arr(source.newWords)
    .map((word) => {
      const item = obj(word);
      return {
        term: str(item.term, 80),
        translation: str(item.translation, 160),
        example: str(item.example, 300),
        exampleTranslation: str(item.exampleTranslation, 300),
      };
    })
    .filter((word) => word.term && word.translation)
    .slice(0, LIMITS.maxNewWords);

  const explanation = str(focus.explanation, 1500);

  if (lines.length < LIMITS.minLines) issues.push('reading text is too short');
  if (questions.length < LIMITS.minQuestions) {
    issues.push('no usable comprehension questions');
  }
  if (practice.length < LIMITS.minPractice) {
    issues.push('too few usable practice exercises');
  }
  if (!explanation) issues.push('missing grammar explanation');
  const story = source.story === undefined ? null : parseStory(source.story, issues);
  if (!story && !lessonTask.instructions) issues.push('missing story');

  const fatal =
    lines.length < LIMITS.minLines ||
    questions.length < LIMITS.minQuestions ||
    practice.length < LIMITS.minPractice ||
    !explanation ||
    (!story && !lessonTask.instructions);

  const coverage = targetCoverage(fullText, targets);
  if (coverage < 0.3) {
    issues.push(`only ${Math.round(coverage * 100)}% of target words appear in the text`);
  }
  const types = new Set(practice.map((exercise) => exercise.type));
  if (practice.length && types.size < 3) {
    issues.push('practice uses fewer than three exercise types');
  }

  return {
    objective: str(source.objective, 300),
    issues,
    content: fatal
      ? null
      : {
          input: {
            kind: (['dialogue', 'story', 'text'] as const).includes(
              str(input.kind) as 'dialogue',
            )
              ? (str(input.kind) as LessonContent['input']['kind'])
              : 'dialogue',
            title: str(input.title, 120),
            lines,
            glossary,
            questions,
          },
          focus: {
            grammarId: str(focus.grammarId, 80),
            title: str(focus.title, 120),
            explanation,
            examples: arr(focus.examples)
              .map((example) => {
                const item = obj(example);
                return {
                  text: str(item.text, 300),
                  translation: str(item.translation, 300),
                };
              })
              .filter((example) => example.text)
              .slice(0, 6),
          },
          practice,
          ...(story ? { story } : {}),
          ...(lessonTask.instructions ? { task: lessonTask } : {}),
          newWords,
          targetCoverage: coverage,
        },
  };
}

/**
 * The closing story: short enough to be read aloud in one go (the voice
 * function's limit), with glosses for words that really occur in it and up to
 * four comprehension questions. Returns null when too little of it is usable.
 */
function parseStory(raw: unknown, issues: string[]): LessonInput | null {
  const source = obj(raw);
  let total = 0;
  const lines: DialogueLine[] = [];
  for (const line of arr(source.lines)) {
    const item = obj(line);
    const text = str(item.text, LIMITS.maxLineChars);
    if (!text) continue;
    if (total + text.length > LIMITS.maxStoryChars || lines.length >= LIMITS.maxStoryLines) break;
    total += text.length + 1;
    lines.push({
      speaker: '',
      text,
      translation: str(item.translation, LIMITS.maxLineChars),
      // The first line always starts the story; mark only later breaks.
      ...(lines.length && item.paragraphStart === true ? { paragraph: true } : {}),
    });
  }
  if (lines.length < LIMITS.minStoryLines) {
    issues.push('story is too short');
    return null;
  }

  const storyText = ` ${normalizeAnswer(lines.map((line) => line.text).join(' '))} `;
  const glossary: GlossEntry[] = arr(source.glossary)
    .map((entry) => {
      const item = obj(entry);
      return {
        form: str(item.form, 80),
        lemma: str(item.lemma, 80),
        translation: str(item.translation, 160),
        note: str(item.note, 200),
      };
    })
    .filter(
      (entry) =>
        entry.form &&
        entry.translation &&
        storyText.includes(` ${normalizeAnswer(entry.form)} `),
    )
    .slice(0, LIMITS.maxGlossary);

  const questions = collect(
    arr(source.questions).slice(0, LIMITS.maxStoryQuestions),
    'story-question',
    'multiple_choice',
    issues,
  );
  if (!questions.length) {
    issues.push('story has no usable questions');
    return null;
  }

  return { kind: 'story', title: str(source.title, 120), lines, glossary, questions };
}

function collect(
  items: unknown[],
  prefix: string,
  forcedType: ExerciseType | undefined,
  issues: string[],
) {
  const valid: Exercise[] = [];
  items.forEach((item, index) => {
    const result = validateExercise(item, `${prefix}-${index + 1}`, forcedType);
    if (typeof result === 'string') {
      issues.push(`${prefix} ${index + 1} dropped: ${result}`);
    } else {
      valid.push(result);
    }
  });
  return valid;
}
