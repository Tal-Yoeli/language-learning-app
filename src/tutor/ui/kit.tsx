import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

/**
 * Small UI kit for the tutor screens. It mirrors the palette, radii and type
 * scale already used in AppV5 so the new lesson looks like the same app,
 * without pulling more into the 4,800-line component.
 */

export const colors = {
  page: '#F6F5F1',
  ink: '#17212B',
  inkSoft: '#38424C',
  muted: '#52606D',
  faint: '#82909C',
  line: '#DEDBD3',
  lineStrong: '#D3D0C8',
  surface: '#FFFFFF',
  surfaceAlt: '#FBFAF7',
  teal: '#1F5E59',
  tealMid: '#24706A',
  tealSoft: '#DFF1EC',
  tealPale: '#F3F8F6',
  accent: '#B65F32',
  accentSoft: '#F7E7CD',
  danger: '#A33A2A',
  dangerSoft: '#F9E3DF',
  warning: '#8A5A1B',
  track: '#DFE4E6',
  night: '#17212B',
  nightText: '#F0C49A',
};

type ButtonKind = 'primary' | 'accent' | 'secondary' | 'quiet' | 'danger';

export function Button({
  label,
  onPress,
  kind = 'secondary',
  icon: Icon,
  disabled,
  loading,
  compact,
  style,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: LucideIcon;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
}) {
  const inactive = Boolean(disabled || loading);
  const filled = kind === 'primary' || kind === 'accent';
  const tint = filled
    ? '#FFFFFF'
    : kind === 'danger'
      ? colors.danger
      : kind === 'quiet'
        ? colors.muted
        : colors.teal;

  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: Boolean(loading) }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        kind === 'primary' && styles.buttonPrimary,
        kind === 'accent' && styles.buttonAccent,
        kind === 'quiet' && styles.buttonQuiet,
        kind === 'danger' && styles.buttonDanger,
        inactive && styles.disabled,
        pressed && !inactive && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={tint} size="small" />
      ) : Icon ? (
        <Icon color={tint} size={compact ? 16 : 18} strokeWidth={2.4} />
      ) : null}
      <Text
        style={[
          styles.buttonText,
          compact && styles.buttonTextCompact,
          { color: tint },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Card({
  children,
  tone = 'plain',
  style,
}: {
  children: ReactNode;
  tone?: 'plain' | 'teal' | 'night' | 'soft';
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.card,
        tone === 'teal' && styles.cardTeal,
        tone === 'night' && styles.cardNight,
        tone === 'soft' && styles.cardSoft,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Eyebrow({ children, light }: { children: ReactNode; light?: boolean }) {
  return <Text style={[styles.eyebrow, light && { color: colors.nightText }]}>{children}</Text>;
}

export function Title({ children, light }: { children: ReactNode; light?: boolean }) {
  return <Text style={[styles.title, light && { color: '#FFFFFF' }]}>{children}</Text>;
}

export function Body({
  children,
  muted,
  light,
  style,
}: {
  children: ReactNode;
  muted?: boolean;
  light?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text
      style={[
        styles.body,
        muted && { color: colors.muted },
        light && { color: '#E6ECEF' },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${clamped * 100}%` }]} />
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        active && styles.chipActive,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

export function Row({
  children,
  wrap,
  style,
}: {
  children: ReactNode;
  wrap?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.row, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>
  );
}

/**
 * Right-to-left when the first letter is Hebrew or Arabic — the same rule
 * browsers use for a paragraph's base direction. Checking for *any* RTL letter
 * would flip a Greek sentence that merely ends in a Hebrew gloss.
 */
export function isRtl(text: string) {
  const firstLetter = text.match(/\p{L}/u)?.[0] ?? '';
  return /[֐-ࣿ]/.test(firstLetter);
}

export function rtlStyle(text: string) {
  return isRtl(text)
    ? ({ writingDirection: 'rtl', textAlign: 'right' } as const)
    : null;
}

export const styles = StyleSheet.create({
  pressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.42 },
  button: {
    minHeight: 49,
    alignItems: 'center',
    borderColor: colors.tealMid,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  buttonCompact: { minHeight: 40, paddingHorizontal: 11, gap: 6 },
  buttonPrimary: { borderWidth: 0, backgroundColor: colors.teal },
  buttonAccent: { borderWidth: 0, backgroundColor: colors.accent, minHeight: 54 },
  buttonQuiet: { borderColor: colors.lineStrong, backgroundColor: colors.surfaceAlt },
  buttonDanger: { borderColor: colors.dangerSoft, backgroundColor: colors.dangerSoft },
  buttonText: {
    fontSize: 15,
    fontWeight: '900',
    flexShrink: 1,
    textAlign: 'center',
  },
  buttonTextCompact: { fontSize: 14, fontWeight: '800' },
  card: {
    borderColor: colors.line,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: colors.surface,
    padding: 16,
    gap: 12,
  },
  cardTeal: { borderColor: '#C9DDD7', backgroundColor: colors.tealPale },
  cardNight: { borderWidth: 0, backgroundColor: colors.night, padding: 20 },
  cardSoft: { borderColor: colors.lineStrong, backgroundColor: colors.surfaceAlt },
  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  title: { color: colors.ink, fontSize: 21, fontWeight: '900', lineHeight: 27 },
  body: { color: colors.inkSoft, fontSize: 15, lineHeight: 22 },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.track,
    overflow: 'hidden',
  },
  fill: { height: 8, backgroundColor: colors.tealMid },
  chip: {
    borderColor: colors.lineStrong,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: colors.surfaceAlt,
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 13,
  },
  chipActive: { borderColor: colors.tealMid, backgroundColor: colors.tealSoft },
  chipText: { color: colors.muted, fontSize: 14, fontWeight: '800' },
  chipTextActive: { color: colors.teal },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
});
