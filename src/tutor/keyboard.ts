import { findSupportedLanguage } from './languages.ts';

/**
 * In-app keyboards (pure logic). Phones do not let an app inside Expo Go or a
 * browser switch the system keyboard, and many computers have no layout for
 * the learning language, so lessons bring their own.
 *
 * Every letter key also records its physical position on a computer keyboard
 * (`KeyboardEvent.code`, which is the same whatever layout the computer is set
 * to). On a computer, pressing the key where "A" sits types "α" in Greek,
 * "ش" in Arabic or "ф" in Russian — the standard layouts of those languages.
 */

export type Key =
  | { kind: 'char'; value: string; code?: string }
  | { kind: 'accent'; code?: string }
  | { kind: 'diaeresis'; code?: string }
  | { kind: 'shift' }
  | { kind: 'backspace' }
  | { kind: 'space' };

export type KeyboardLayout = {
  id: string;
  label: string;
  /** Locale for upper-casing (Turkish i → İ). */
  locale: string;
  /** Whether letters have capitals (Arabic and Hebrew do not). */
  cased: boolean;
  rows: Key[][];
};

const ROW1 = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight'];
const ROW2 = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'];
const ROW3 = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'];

/**
 * Letters laid out on physical positions. An empty string skips a position
 * (that key types nothing special in this layout).
 */
function positioned(letters: string[], codes: string[]): Key[] {
  return letters
    .map((value, index): Key | null =>
      value ? { kind: 'char', value, code: codes[index] } : null,
    )
    .filter((key): key is Key => key !== null);
}

const chars = (letters: string) =>
  Array.from(letters).map((value): Key => ({ kind: 'char', value }));

const SHIFT: Key = { kind: 'shift' };
const BACKSPACE: Key = { kind: 'backspace' };
const SPACE: Key = { kind: 'space' };

const latin = (id: string, label: string, locale: string, extras: string): KeyboardLayout => ({
  id,
  label,
  locale,
  cased: true,
  rows: [
    ...(extras ? [chars(extras)] : []),
    positioned(Array.from('qwertyuiop'), ROW1),
    positioned(Array.from('asdfghjkl'), ROW2),
    [SHIFT, ...positioned(Array.from('zxcvbnm'), ROW3), BACKSPACE],
    [...chars(','), SPACE, ...chars('.?')],
  ],
});

const LAYOUTS: Record<string, KeyboardLayout> = {
  greek: {
    id: 'greek',
    label: 'Greek keyboard',
    locale: 'el',
    cased: true,
    rows: [
      positioned(['', 'ς', 'ε', 'ρ', 'τ', 'υ', 'θ', 'ι', 'ο', 'π'], ROW1),
      positioned(Array.from('ασδφγηξκλ'), ROW2),
      [SHIFT, ...positioned(Array.from('ζχψωβνμ'), ROW3), BACKSPACE],
      [
        // Standard Greek layout: the ; key is the accent, Shift+; the diaeresis.
        { kind: 'accent', code: 'Semicolon' },
        { kind: 'diaeresis', code: 'Shift+Semicolon' },
        { kind: 'char', value: ',', code: 'Comma' },
        SPACE,
        { kind: 'char', value: '.', code: 'Period' },
        // The Greek question mark looks like a semicolon and sits on Q.
        { kind: 'char', value: ';', code: 'KeyQ' },
      ],
    ],
  },
  russian: {
    id: 'russian',
    label: 'Russian keyboard',
    locale: 'ru',
    cased: true,
    rows: [
      positioned(Array.from('йцукенгшщзхъ'), ROW1),
      positioned(Array.from('фывапролджэ'), ROW2),
      [SHIFT, ...positioned(Array.from('ячсмитьбю'), ROW3), BACKSPACE],
      [{ kind: 'char', value: 'ё', code: 'Backquote' }, ...chars(','), SPACE, ...chars('.?')],
    ],
  },
  arabic: {
    id: 'arabic',
    label: 'Arabic keyboard',
    locale: 'ar',
    cased: false,
    rows: [
      positioned(Array.from('ضصثقفغعهخحجد'), ROW1),
      positioned(Array.from('شسيبلاتنمكط'), ROW2),
      [...positioned(['ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ'], ROW3), BACKSPACE],
      [{ kind: 'char', value: 'ذ', code: 'Backquote' }, ...chars('،'), SPACE, ...chars('.؟')],
    ],
  },
  hebrew: {
    id: 'hebrew',
    label: 'Hebrew keyboard',
    locale: 'he',
    cased: false,
    rows: [
      positioned(['', "'", 'ק', 'ר', 'א', 'ט', 'ו', 'ן', 'ם', 'פ'], ROW1),
      positioned(Array.from('שדגכעיחלךף'), ROW2),
      [...positioned(Array.from('זסבהנמצתץ'), ROW3), BACKSPACE],
      [...chars(','), SPACE, ...chars('.?')],
    ],
  },
  spanish: latin('spanish', 'Spanish keyboard', 'es', 'áéíóúñü¿¡'),
  french: latin('french', 'French keyboard', 'fr', 'éèêàâçëîïôùûœ'),
  italian: latin('italian', 'Italian keyboard', 'it', 'àèéìòù'),
  german: latin('german', 'German keyboard', 'de', 'äöüß'),
  portuguese: latin('portuguese', 'Portuguese keyboard', 'pt', 'áâãàçéêíóôõú'),
  turkish: latin('turkish', 'Turkish keyboard', 'tr', 'çğıİöşü'),
  english: latin('english', 'English keyboard', 'en', ''),
};

export function layoutForLanguage(languageName: string): KeyboardLayout | null {
  const language = findSupportedLanguage(languageName);
  return language ? LAYOUTS[language.keyboard] ?? null : null;
}

/** Physical key → in-app key, e.g. "KeyA" → α, "Shift+Semicolon" → diaeresis. */
export function physicalKeyMap(layout: KeyboardLayout) {
  const map = new Map<string, Key>();
  for (const row of layout.rows) {
    for (const key of row) {
      if ('code' in key && key.code) map.set(key.code, key);
    }
  }
  return map;
}

/**
 * Translates a physical key press into an in-app key, or null to let the
 * computer handle it (shortcuts, arrows, Enter, Backspace, and keys that
 * already type the right alphabet because the computer has that layout).
 */
export function mapPhysicalKey(
  layout: KeyboardLayout,
  map: Map<string, Key>,
  event: { code: string; key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  isTargetCharacter: (character: string) => boolean,
): Key | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  // The computer already has this language's layout: type natively.
  if (event.key.length === 1 && isTargetCharacter(event.key)) return null;
  const fallback = event.code ? null : codeFromKey(event.key);
  const code = event.code || fallback?.code || '';
  const shift = event.shiftKey || Boolean(fallback?.shift);
  if (!code) return null;
  const shifted = shift ? map.get(`Shift+${code}`) : undefined;
  return shifted ?? map.get(code) ?? null;
}

const PUNCTUATION_CODES: Record<string, { code: string; shift?: boolean }> = {
  ';': { code: 'Semicolon' },
  ':': { code: 'Semicolon', shift: true },
  "'": { code: 'Quote' },
  ',': { code: 'Comma' },
  '.': { code: 'Period' },
  '/': { code: 'Slash' },
  '[': { code: 'BracketLeft' },
  ']': { code: 'BracketRight' },
  '`': { code: 'Backquote' },
};

/**
 * Some keyboards (on-screen ones, remote and automation tools) send no key
 * position. For an English-layout character the position can be inferred.
 */
function codeFromKey(key: string): { code: string; shift?: boolean } | null {
  if (/^[a-z]$/.test(key)) return { code: `Key${key.toUpperCase()}` };
  if (/^[A-Z]$/.test(key)) return { code: `Key${key}`, shift: true };
  return PUNCTUATION_CODES[key] ?? null;
}

const TONOS: Record<string, string> = {
  α: 'ά', ε: 'έ', η: 'ή', ι: 'ί', ο: 'ό', υ: 'ύ', ω: 'ώ',
  Α: 'Ά', Ε: 'Έ', Η: 'Ή', Ι: 'Ί', Ο: 'Ό', Υ: 'Ύ', Ω: 'Ώ',
  ϊ: 'ΐ', ϋ: 'ΰ',
};
const DIAERESIS: Record<string, string> = {
  ι: 'ϊ', υ: 'ϋ', Ι: 'Ϊ', Υ: 'Ϋ', ί: 'ΐ', ύ: 'ΰ',
};

export type Selection = { start: number; end: number };

export type KeyboardState = {
  text: string;
  selection: Selection;
  shift: boolean;
  /** A dead key waiting for the next letter. */
  pending: 'accent' | 'diaeresis' | null;
};

function insert(state: KeyboardState, value: string): KeyboardState {
  const { text, selection } = state;
  const start = Math.max(0, Math.min(selection.start, text.length));
  const end = Math.max(start, Math.min(selection.end, text.length));
  const next = text.slice(0, start) + value + text.slice(end);
  const caret = start + value.length;
  return { ...state, text: next, selection: { start: caret, end: caret } };
}

function upper(value: string, locale: string) {
  // Final sigma never appears in capitals.
  if (value === 'ς') return 'Σ';
  return value.toLocaleUpperCase(locale);
}

/** Applies one key press: dead keys mark the next vowel, shift is one-shot. */
export function applyKey(state: KeyboardState, key: Key, locale = 'el'): KeyboardState {
  switch (key.kind) {
    case 'shift':
      return { ...state, shift: !state.shift };
    case 'accent':
    case 'diaeresis':
      return { ...state, pending: state.pending === key.kind ? null : key.kind };
    case 'space':
      return { ...insert(state, ' '), pending: null, shift: false };
    case 'backspace': {
      const { text, selection } = state;
      if (selection.start !== selection.end) {
        return { ...insert(state, ''), pending: null };
      }
      if (selection.start === 0) return { ...state, pending: null };
      const caret = selection.start - 1;
      return {
        ...state,
        pending: null,
        text: text.slice(0, caret) + text.slice(selection.start),
        selection: { start: caret, end: caret },
      };
    }
    case 'char': {
      let value = state.shift ? upper(key.value, locale) : key.value;
      if (state.pending === 'accent') value = TONOS[value] ?? value;
      if (state.pending === 'diaeresis') value = DIAERESIS[value] ?? value;
      return { ...insert(state, value), shift: false, pending: null };
    }
  }
}

export function keyLabel(key: Key, state: Pick<KeyboardState, 'shift'>, locale = 'el') {
  switch (key.kind) {
    case 'char':
      return state.shift ? upper(key.value, locale) : key.value;
    case 'accent':
      return '΄';
    case 'diaeresis':
      return '¨';
    case 'shift':
      return '⇧';
    case 'backspace':
      return '⌫';
    case 'space':
      return 'space';
  }
}

/** The computer key a learner presses for this key, for a small hint label. */
export function physicalHint(key: Key) {
  if (!('code' in key) || !key.code) return '';
  const code = key.code.replace('Shift+', '⇧');
  if (code.startsWith('Key')) return code.slice(3);
  const symbols: Record<string, string> = {
    Semicolon: ';', '⇧Semicolon': '⇧;', Quote: "'", Comma: ',', Period: '.',
    Slash: '/', BracketLeft: '[', BracketRight: ']', Backquote: '`',
  };
  return symbols[code] ?? '';
}
