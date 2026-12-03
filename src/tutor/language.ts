import { normalizeAnswer } from '../lib/learning.ts';
import { findSupportedLanguage, type Script } from './languages.ts';

/**
 * Small, deterministic language checks used to keep AI output honest:
 * explanations must be in the learner's mother tongue, hints must not give the
 * answer away, and multiple-choice answers must not always sit first.
 *
 * Script detection only works between languages with different alphabets
 * (Hebrew vs Greek, Arabic vs English…). When two languages share a script it
 * returns "unknown" and every check passes, rather than guessing.
 */

const SCRIPT_RANGES: Record<Script, RegExp> = {
  hebrew: /[֐-׿]/u,
  arabic: /[؀-ۿݐ-ݿࢠ-ࣿ]/u,
  greek: /[Ͱ-Ͽἀ-῿]/u,
  cyrillic: /[Ѐ-ӿ]/u,
  latin: /[A-Za-zÀ-ɏ]/u,
};

export function scriptForLanguage(languageName: string): Script | null {
  return findSupportedLanguage(languageName)?.script ?? null;
}

/** BCP-47 tag used as a keyboard/spell-check hint, or undefined if unknown. */
export function localeForLanguage(languageName: string): string | undefined {
  return findSupportedLanguage(languageName)?.locale;
}

/** The script most of the text's letters belong to, or null if none. */
export function dominantScript(text: string): Script | null {
  const counts = new Map<Script, number>();
  for (const char of text) {
    for (const [script, pattern] of Object.entries(SCRIPT_RANGES) as Array<[Script, RegExp]>) {
      if (pattern.test(char)) {
        counts.set(script, (counts.get(script) ?? 0) + 1);
        break;
      }
    }
  }
  let best: Script | null = null;
  let bestCount = 0;
  for (const [script, count] of counts) {
    if (count > bestCount) {
      best = script;
      bestCount = count;
    }
  }
  return best;
}

function letterShare(text: string, script: Script) {
  let total = 0;
  let matching = 0;
  for (const char of text) {
    if (!/\p{L}/u.test(char)) continue;
    total += 1;
    if (SCRIPT_RANGES[script].test(char)) matching += 1;
  }
  return total ? matching / total : 1;
}

/**
 * Guidance text is acceptable unless it is written mostly in the *learning*
 * language's alphabet — a Greek explanation shown to a Hebrew speaker.
 * Quoting a few Greek words inside a Hebrew explanation is fine, and so is the
 * app's own English UI text; only target-language prose is rejected.
 */
export function looksLikeLanguage(
  text: string,
  motherTongue: string,
  learningLanguage: string,
) {
  const mother = scriptForLanguage(motherTongue);
  const learning = scriptForLanguage(learningLanguage);
  if (!text.trim() || !mother || !learning || mother === learning) return true;
  return letterShare(text, learning) < 0.6;
}

/**
 * The learner typed in the wrong alphabet (e.g. Hebrew where Greek was
 * expected). Such an answer should get "answer in Greek", not a wasted try.
 */
export function answeredInWrongScript(response: string, expected: string) {
  const responseScript = dominantScript(response);
  const expectedScript = dominantScript(expected);
  return Boolean(responseScript && expectedScript && responseScript !== expectedScript);
}

/** Content words of an answer, ignoring very short function words. */
function answerWords(answers: string[]) {
  return Array.from(
    new Set(
      answers
        .flatMap((answer) => normalizeAnswer(answer).split(' '))
        .filter((word) => word.length >= 3),
    ),
  );
}

/**
 * A hint or retry pointer gives the answer away when it contains the answer
 * itself, any of its content words (in any inflection sharing a stem), or —
 * when the hint is written in another alphabet — a quoted fragment that the
 * answer starts with: "starts with ν" or "begins with Θα" make recall trivial.
 */
export function revealsAnswer(text: string, answers: string[]) {
  const normalized = ` ${normalizeAnswer(text)} `;
  if (!normalized.trim()) return false;
  const tokens = normalized.split(' ').filter(Boolean);

  const leaksWord = answerWords(answers).some((word) => {
    if (normalized.includes(` ${word} `)) return true;
    if (word.length < 5) return false;
    const stem = word.slice(0, word.length - 2);
    return tokens.some((token) => token.length >= 4 && token.startsWith(stem));
  });
  if (leaksWord) return true;

  // Fragments only count when quoted from the answer's alphabet inside a hint
  // in another one; between same-alphabet languages ("a", "de") every short
  // word would look like a prefix.
  const answerScript = dominantScript(answers.join(' '));
  if (!answerScript || dominantScript(text) === answerScript) return false;
  const words = answers
    .flatMap((answer) => normalizeAnswer(answer).split(' '))
    .filter(Boolean);
  return tokens.some(
    (token) =>
      dominantScript(token) === answerScript &&
      words.some((word) => word.startsWith(token)),
  );
}

/** Deterministic string hash (FNV-1a), for stable per-item shuffles. */
function hash(seed: string) {
  let value = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    value ^= seed.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

/**
 * Shuffle that is the same for the same seed, so options do not jump around
 * on re-render or after resuming, but differ between questions.
 */
export function seededShuffle<T>(items: T[], seed: string): T[] {
  const result = items.slice();
  let state = hash(seed) || 1;
  const next = () => {
    // xorshift32
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Whether a text uses a word, allowing inflection for single words of five or
 * more letters (τυρόπιτα / τυρόπιτες). Multi-word phrases must appear whole.
 */
export function textUsesWord(text: string, term: string) {
  const word = normalizeAnswer(term);
  const normalized = ` ${normalizeAnswer(text)} `;
  if (!word) return false;
  if (normalized.includes(` ${word} `)) return true;
  if (word.includes(' ') || word.length < 5) return false;
  const stem = word.slice(0, word.length - 2);
  return normalized.split(' ').some((token) => token.length >= 4 && token.startsWith(stem));
}

/**
 * Orders the options of a choice question. The answer's position rotates
 * through the slots from one question to the next (`index`), starting at a
 * lesson-specific offset, so it is never in the same place twice in a row
 * and every position is used about equally — a plain shuffle can put it
 * first several times running, which learners rightly notice. The other
 * options are shuffled around it.
 */
export function arrangeOptions(
  options: string[],
  answer: string,
  lessonSeed: string,
  index: number,
): string[] {
  const answerKey = normalizeAnswer(answer);
  const position = options.findIndex((option) => normalizeAnswer(option) === answerKey);
  if (position < 0 || options.length < 2) return seededShuffle(options, `${lessonSeed}|${index}`);
  const others = seededShuffle(
    options.filter((_, i) => i !== position),
    `${lessonSeed}|${index}|others`,
  );
  const slot = (hash(lessonSeed) + index) % options.length;
  return [...others.slice(0, slot), options[position], ...others.slice(slot)];
}

/** The number at the end of an item id ("practice-3" → 3), or a hash. */
export function itemNumber(id: string) {
  const match = id.match(/(\d+)$/);
  return match ? Number(match[1]) : hash(id);
}
