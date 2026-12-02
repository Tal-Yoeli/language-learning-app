import { scriptForLanguage } from './language.ts';

/**
 * In-app keyboard logic (pure). Phones do not let an app inside Expo Go or a
 * browser switch the system keyboard to Greek, so lessons bring their own key
 * layout for answers in the learning language. Layouts are data per alphabet;
 * Greek is the first.
 */

export type Key =
  | { kind: 'char'; value: string }
  | { kind: 'accent' }
  | { kind: 'diaeresis' }
  | { kind: 'shift' }
  | { kind: 'backspace' }
  | { kind: 'space' };

export type KeyboardLayout = { id: string; label: string; rows: Key[][] };

const chars = (letters: string) =>
  Array.from(letters).map((value): Key => ({ kind: 'char', value }));

/** Standard Greek layout (as on Greek phone keyboards), plus accent keys. */
const GREEK: KeyboardLayout = {
  id: 'greek',
  label: 'Greek keyboard',
  rows: [
    chars('ςερτυθιοπ'),
    chars('ασδφγηξκλ'),
    [{ kind: 'shift' }, ...chars('ζχψωβνμ'), { kind: 'backspace' }],
    [{ kind: 'accent' }, { kind: 'diaeresis' }, ...chars(','), { kind: 'space' }, ...chars('.;')],
  ],
};

const LAYOUTS: Record<string, KeyboardLayout> = { greek: GREEK };

export function layoutForLanguage(languageName: string): KeyboardLayout | null {
  const script = scriptForLanguage(languageName);
  return script ? LAYOUTS[script] ?? null : null;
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

/** Applies one key press: dead keys mark the next vowel, shift is one-shot. */
export function applyKey(state: KeyboardState, key: Key): KeyboardState {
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
      let value = state.shift ? key.value.toLocaleUpperCase('el') : key.value;
      // Final sigma never starts a word or appears in capitals.
      if (state.shift && key.value === 'ς') value = 'Σ';
      if (state.pending === 'accent') value = TONOS[value] ?? value;
      if (state.pending === 'diaeresis') value = DIAERESIS[value] ?? value;
      return { ...insert(state, value), shift: false, pending: null };
    }
  }
}

export function keyLabel(key: Key, state: Pick<KeyboardState, 'shift'>) {
  switch (key.kind) {
    case 'char':
      return state.shift && key.value !== 'ς' ? key.value.toLocaleUpperCase('el') : key.value;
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
