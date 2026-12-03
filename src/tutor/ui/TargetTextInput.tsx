import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';

import {
  applyKey,
  keyLabel,
  layoutForLanguage,
  mapPhysicalKey,
  physicalHint,
  physicalKeyMap,
  type Key,
  type KeyboardState,
  type Selection,
} from '../keyboard';
import { dominantScript, localeForLanguage, scriptForLanguage } from '../language';
import { colors, styles as kit } from './kit';

/**
 * A text field for answers in a given language. When the app has a keyboard
 * for that language it shows its own keys, keeps the phone's keyboard closed,
 * and on a computer turns physical key presses into that language's letters
 * (by key position), so no keyboard layout has to be installed.
 * The learner can switch to their normal keyboard; the choice is saved.
 */

const PREF_KEY = 'language-learning/keyboard/v2';

// ---- preference store (module-level, persisted) ---------------------------

// On by default everywhere: on a computer it is what lets a learner type
// Greek without a Greek layout installed.
let useInApp = true;
let loaded = false;
const listeners = new Set<() => void>();

function setPreference(value: boolean) {
  useInApp = value;
  listeners.forEach((listener) => listener());
  AsyncStorage.setItem(PREF_KEY, value ? 'in-app' : 'system').catch(() => {});
}

function loadPreference() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(PREF_KEY)
    .then((stored) => {
      if (stored === 'in-app' || stored === 'system') {
        useInApp = stored === 'in-app';
        listeners.forEach((listener) => listener());
      }
    })
    .catch(() => {});
}

function useInAppPreference() {
  useEffect(loadPreference, []);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => useInApp,
    () => useInApp,
  );
}

/** A mouse/trackpad computer, where physical keys exist and hints help. */
function hasFinePointer() {
  if (Platform.OS !== 'web') return false;
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
  } catch {
    return false;
  }
}

type WebKeyboardEvent = {
  code: string;
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  getModifierState?: (name: string) => boolean;
  preventDefault: () => void;
};

// ---- component --------------------------------------------------------------

export default function TargetTextInput({
  value,
  onChangeText,
  languageName,
  placeholder,
  multiline,
  editable = true,
  allowInApp = true,
  onSubmit,
  style,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  languageName: string;
  placeholder: string;
  multiline?: boolean;
  editable?: boolean;
  /** False for answers in the learner's own language: their keyboard has it. */
  allowInApp?: boolean;
  onSubmit?: () => void;
  style?: StyleProp<TextStyle>;
  accessibilityLabel: string;
}) {
  const layout = allowInApp ? layoutForLanguage(languageName) : null;
  const preferInApp = useInAppPreference();
  const inApp = Boolean(layout) && preferInApp;
  const locale = localeForLanguage(languageName);
  const targetScript = scriptForLanguage(languageName);
  const showHints = useMemo(hasFinePointer, []);
  const physical = useMemo(() => (layout ? physicalKeyMap(layout) : null), [layout]);

  const [shift, setShift] = useState(false);
  const [pending, setPending] = useState<KeyboardState['pending']>(null);
  // Mirrors of shift/pending that update instantly: keys typed faster than
  // React re-renders must still see the accent key pressed just before.
  const shiftRef = useRef(false);
  const pendingRef = useRef<KeyboardState['pending']>(null);
  const [flash, setFlash] = useState('');
  // Where the caret is. Tracked from the field, and forced back onto it right
  // after an app-keyboard press so typing continues where the learner is.
  const selection = useRef<Selection>({ start: value.length, end: value.length });
  const [forced, setForced] = useState<Selection | undefined>(undefined);
  const inputRef = useRef<TextInput>(null);

  // Text replaced from outside (a new exercise) puts the caret at the end.
  const lastValue = useRef(value);
  if (value !== lastValue.current && !forced) {
    selection.current = { start: value.length, end: value.length };
  }
  lastValue.current = value;

  function press(key: Key, shiftOverride?: boolean) {
    if (!editable || !layout) return;
    const next = applyKey(
      {
        text: lastValue.current,
        selection: selection.current,
        shift: shiftOverride ?? shiftRef.current,
        pending: pendingRef.current,
      },
      key,
      layout.locale,
    );
    // A physical Shift is held, not toggled: it must not stay on afterwards.
    shiftRef.current = shiftOverride === undefined ? next.shift : false;
    pendingRef.current = next.pending;
    setShift(shiftRef.current);
    setPending(next.pending);
    selection.current = next.selection;
    if (next.text !== lastValue.current) {
      lastValue.current = next.text;
      setForced(next.selection);
      onChangeText(next.text);
    }
  }

  // The latest press, for the DOM listener below without re-attaching it.
  const pressRef = useRef(press);
  pressRef.current = press;

  // Computer keyboard → app keyboard (web only).
  useEffect(() => {
    if (Platform.OS !== 'web' || !inApp || !layout || !physical) return;
    const node = inputRef.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;

    const onKeyDown = (event: WebKeyboardEvent) => {
      const key = mapPhysicalKey(layout, physical, event, (character) =>
        Boolean(targetScript) && dominantScript(character) === targetScript,
      );
      if (!key) return;
      event.preventDefault();
      const caps = event.getModifierState?.('CapsLock') ?? false;
      const shifted =
        key.kind === 'char' && layout.cased ? event.shiftKey !== caps : false;
      pressRef.current(key, shifted);
      if ('code' in key && key.code) {
        setFlash(key.code);
        setTimeout(() => setFlash((current) => (current === key.code ? '' : current)), 140);
      }
    };
    node.addEventListener('keydown', onKeyDown as unknown as EventListener);
    return () => node.removeEventListener('keydown', onKeyDown as unknown as EventListener);
  }, [inApp, layout, physical, targetScript]);

  return (
    <View style={local.wrap}>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        autoCapitalize="none"
        autoCorrect={false}
        blurOnSubmit
        editable={editable}
        // `inputMode="none"` keeps the phone keyboard closed in mobile
        // browsers (incl. iOS Safari); showSoftInputOnFocus does it natively.
        // Physical keys on a computer still reach the field.
        inputMode={inApp ? 'none' : undefined}
        multiline={multiline}
        onChangeText={(text) => {
          lastValue.current = text;
          onChangeText(text);
        }}
        onSelectionChange={(event) => {
          selection.current = event.nativeEvent.selection;
          if (forced) setForced(undefined);
        }}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        ref={inputRef}
        returnKeyType="done"
        selection={forced}
        showSoftInputOnFocus={!inApp}
        style={style}
        value={value}
        {...(Platform.OS === 'web' && locale ? { lang: locale } : {})}
      />

      {inApp && layout && editable ? (
        <View accessibilityLabel={layout.label} style={local.keyboard}>
          {layout.rows.map((row, rowIndex) => (
            <View key={rowIndex} style={local.row}>
              {row.map((key, keyIndex) => {
                const active =
                  (key.kind === 'shift' && shift) ||
                  (key.kind === 'accent' && pending === 'accent') ||
                  (key.kind === 'diaeresis' && pending === 'diaeresis') ||
                  ('code' in key && Boolean(key.code) && key.code === flash);
                const label = keyLabel(key, { shift }, layout.locale);
                const hint = showHints ? physicalHint(key) : '';
                return (
                  <Pressable
                    accessibilityLabel={
                      key.kind === 'char' ? label : key.kind === 'space' ? 'space' : key.kind
                    }
                    accessibilityRole="button"
                    // Keep focus (and the caret) in the text field on web.
                    {...(Platform.OS === 'web'
                      ? { onPointerDown: (event: { preventDefault: () => void }) => event.preventDefault() }
                      : {})}
                    key={`${rowIndex}-${keyIndex}`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      press(key);
                    }}
                    style={({ pressed }) => [
                      local.key,
                      key.kind === 'space' && local.space,
                      key.kind !== 'char' && key.kind !== 'space' && local.functionKey,
                      active && local.keyActive,
                      pressed && kit.pressed,
                    ]}
                  >
                    <Text style={[local.keyText, key.kind === 'space' && local.spaceText]}>
                      {label}
                    </Text>
                    {hint ? <Text style={local.hint}>{hint}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
          {showHints ? (
            <Text style={local.tip}>
              {`Your computer keys type ${languageName} here — the small letters show which key to press.`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {layout && editable ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => setPreference(!inApp)}
          style={local.switch}
        >
          <Text style={local.switchText}>
            {inApp ? 'Use my normal keyboard' : `Use the ${languageName} keyboard`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const local = StyleSheet.create({
  wrap: { gap: 8 },
  keyboard: {
    gap: 6,
    borderRadius: 8,
    backgroundColor: '#E6E9EC',
    padding: 6,
  },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 4 },
  key: {
    flex: 1,
    maxWidth: 46,
    minHeight: 44,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  functionKey: { backgroundColor: '#C9D0D6', maxWidth: 56, flex: 1.3 },
  keyActive: { backgroundColor: colors.tealSoft },
  space: { flex: 4, maxWidth: 220 },
  keyText: { color: colors.ink, fontSize: 19, fontWeight: '600' },
  spaceText: { fontSize: 14, color: colors.muted },
  hint: { position: 'absolute', top: 2, right: 4, color: colors.faint, fontSize: 9, fontWeight: '700' },
  tip: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  switch: { alignSelf: 'flex-end' },
  switchText: { color: colors.teal, fontSize: 13, fontWeight: '800' },
});
