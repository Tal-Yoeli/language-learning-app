import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
  type Key,
  type KeyboardState,
  type Selection,
} from '../keyboard';
import { localeForLanguage } from '../language';
import { colors, styles as kit } from './kit';

/**
 * A text field for answers in a given language. When the app has a key layout
 * for that language (Greek today), it shows its own keyboard and keeps the
 * system one closed, so the learner never has to switch keyboards by hand.
 * The learner can switch back to the system keyboard; the choice is saved.
 */

const PREF_KEY = 'language-learning/keyboard/v1';

// ---- preference store (module-level, persisted) ---------------------------

function defaultPreference() {
  if (Platform.OS !== 'web') return true;
  // On a desktop with a physical keyboard the on-screen keys only get in the way.
  try {
    return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

let useInApp = defaultPreference();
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

// ---- component --------------------------------------------------------------

export default function TargetTextInput({
  value,
  onChangeText,
  languageName,
  placeholder,
  multiline,
  editable = true,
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
  onSubmit?: () => void;
  style?: StyleProp<TextStyle>;
  accessibilityLabel: string;
}) {
  const layout = layoutForLanguage(languageName);
  const preferInApp = useInAppPreference();
  const inApp = Boolean(layout) && preferInApp;
  const locale = localeForLanguage(languageName);

  const [shift, setShift] = useState(false);
  const [pending, setPending] = useState<KeyboardState['pending']>(null);
  // Where the caret is. Tracked from the field, and forced back onto it right
  // after an on-screen key press so typing continues where the learner is.
  const selection = useRef<Selection>({ start: value.length, end: value.length });
  const [forced, setForced] = useState<Selection | undefined>(undefined);

  // Text replaced from outside (a new exercise) puts the caret at the end.
  const lastValue = useRef(value);
  if (value !== lastValue.current && !forced) {
    selection.current = { start: value.length, end: value.length };
  }
  lastValue.current = value;

  function press(key: Key) {
    if (!editable) return;
    void Haptics.selectionAsync();
    const next = applyKey(
      { text: value, selection: selection.current, shift, pending },
      key,
    );
    setShift(next.shift);
    setPending(next.pending);
    selection.current = next.selection;
    if (next.text !== value) {
      lastValue.current = next.text;
      setForced(next.selection);
      onChangeText(next.text);
    }
  }

  return (
    <View style={local.wrap}>
      <TextInput
        accessibilityLabel={accessibilityLabel}
        autoCapitalize="none"
        autoCorrect={false}
        blurOnSubmit
        editable={editable}
        // `inputMode="none"` keeps the system keyboard closed in mobile
        // browsers (incl. iOS Safari); showSoftInputOnFocus does it natively.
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
                  (key.kind === 'diaeresis' && pending === 'diaeresis');
                const label = keyLabel(key, { shift });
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
                    onPress={() => press(key)}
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
                  </Pressable>
                );
              })}
            </View>
          ))}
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
            {inApp ? 'Use my phone keyboard' : `Use the ${languageName} keyboard`}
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
  switch: { alignSelf: 'flex-end' },
  switchText: { color: colors.teal, fontSize: 13, fontWeight: '800' },
});
