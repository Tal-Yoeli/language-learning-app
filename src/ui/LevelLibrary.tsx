import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Layers from 'lucide-react-native/icons/layers';
import Plus from 'lucide-react-native/icons/plus';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import Sparkles from 'lucide-react-native/icons/sparkles';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';

import {
  DECK_SIZE,
  LEVEL_NAMES,
  decksByLevel,
  isCefrLevel,
  suggestedThemes,
  type CefrLevel,
  type LevelKey,
  summarizePlan,
} from '../lib/deckLevels';
import { deckMastery } from '../lib/learning';
import MasteryRing from './MasteryRing';

type Card = { known: number; missed: number; streak: number; ease: number };
type Deck = { id: string; name: string; level?: CefrLevel; cards: Card[] };

export type OrganizeState = {
  busy: boolean;
  progress: string;
  preview: ReturnType<typeof summarizePlan> | null;
  canUndo: boolean;
};

const LEVEL_COLORS: Record<LevelKey, { solid: string; soft: string }> = {
  A1: { solid: '#24706A', soft: '#DFF1EC' },
  A2: { solid: '#3F7F3A', soft: '#E4F1DF' },
  B1: { solid: '#2E6A9E', soft: '#E0ECF6' },
  B2: { solid: '#5A57A8', soft: '#E8E7F6' },
  C1: { solid: '#A2582E', soft: '#F6E7DC' },
  C2: { solid: '#8A3F5E', soft: '#F3E2E9' },
  unsorted: { solid: '#6B7580', soft: '#EEECE7' },
};

export function levelTitle(level: LevelKey) {
  return level === 'unsorted' ? 'Not sorted' : `${level} · ${LEVEL_NAMES[level]}`;
}

/**
 * The deck library, level first: a grid of CEFR levels, and inside a level
 * its decks plus a way to start a new deck there (empty, or 20 AI words at
 * that level). Older decks without a level show as "Not sorted" until the
 * learner organizes them.
 */
export default function LevelLibrary({
  languageName,
  decks,
  selectedDeckId,
  openLevel,
  onOpenLevel,
  onSelectDeck,
  tileWidth,
  onCreateDeck,
  onCreateAiDeck,
  aiBusy,
  aiAvailable,
  organize,
  onOrganize,
  onApplyOrganize,
  onCancelOrganize,
  onUndoOrganize,
}: {
  languageName: string;
  decks: Deck[];
  selectedDeckId: string;
  openLevel: LevelKey | null;
  onOpenLevel: (level: LevelKey | null) => void;
  onSelectDeck: (deckId: string) => void;
  tileWidth: ViewStyle;
  onCreateDeck: (level: CefrLevel, name: string) => void;
  onCreateAiDeck: (level: CefrLevel, topic: string) => void;
  aiBusy: boolean;
  aiAvailable: boolean;
  organize: OrganizeState;
  onOrganize: () => void;
  onApplyOrganize: () => void;
  onCancelOrganize: () => void;
  onUndoOrganize: () => void;
}) {
  const [topic, setTopic] = useState('');
  const groups = decksByLevel<Card, Deck>(decks);
  const unsorted = groups.find((group) => group.level === 'unsorted');
  const open = openLevel ? groups.find((group) => group.level === openLevel) : null;

  if (organize.preview) {
    return (
      <View style={styles.panel}>
        <Text style={styles.title}>New library layout</Text>
        <Text style={styles.text}>
          Every card keeps its progress. Nothing changes until you apply, and you
          can undo it afterwards.
        </Text>
        {organize.preview.map((group) => (
          <View key={group.level} style={styles.previewGroup}>
            <LevelBadge level={group.level} />
            <View style={styles.previewCopy}>
              <Text style={styles.previewTitle}>
                {levelTitle(group.level)} · {group.decks.length} deck
                {group.decks.length === 1 ? '' : 's'}, {group.cardCount} words
              </Text>
              <Text style={styles.text}>
                {group.decks.map((deck) => `${deck.name} (${deck.count})`).join(' · ')}
              </Text>
            </View>
          </View>
        ))}
        <View style={styles.buttonRow}>
          <Pressable
            accessibilityRole="button"
            onPress={onApplyOrganize}
            style={({ pressed }) => [styles.primary, styles.grow, pressed && styles.pressed]}
          >
            <Text style={styles.primaryText}>Apply</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onCancelOrganize}
            style={({ pressed }) => [styles.secondary, styles.grow, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (open) {
    const level = open.level;
    const themes = isCefrLevel(level) ? suggestedThemes(level, decks).slice(0, 6) : [];
    const chosen = topic.trim();
    return (
      <View style={styles.panel}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="All levels"
          onPress={() => onOpenLevel(null)}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <ChevronLeft color="#1F5E59" size={18} strokeWidth={2.6} />
          <Text style={styles.backText}>All levels</Text>
        </Pressable>
        <View style={styles.levelHeader}>
          <LevelBadge level={level} size={46} />
          <View style={styles.previewCopy}>
            <Text style={styles.title}>{levelTitle(level)}</Text>
            <Text style={styles.text}>
              {open.decks.length
                ? `${open.decks.length} deck${open.decks.length === 1 ? '' : 's'} · ${open.cardCount} words. Choose one to study.`
                : 'No decks here yet. Start one below.'}
            </Text>
          </View>
        </View>

        {open.decks.length ? (
          <View style={styles.grid}>
            {open.decks.map((deck) => {
              const active = deck.id === selectedDeckId;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  key={deck.id}
                  onPress={() => onSelectDeck(deck.id)}
                  style={({ pressed }) => [
                    styles.deckTile,
                    tileWidth,
                    active && {
                      borderColor: LEVEL_COLORS[level].solid,
                      backgroundColor: LEVEL_COLORS[level].soft,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.previewCopy}>
                    <Text style={styles.deckName}>{deck.name}</Text>
                    <Text style={styles.count}>{deck.cards.length} words</Text>
                  </View>
                  {deck.cards.length ? (
                    <MasteryRing percent={deckMastery(deck.cards).percent} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {level === 'unsorted' ? (
          <OrganizeBanner organize={organize} onOrganize={onOrganize} aiAvailable={aiAvailable} />
        ) : isCefrLevel(level) ? (
          <View style={styles.create}>
            <Text style={styles.sectionTitle}>New {level} deck</Text>
            {themes.length ? (
              <View style={styles.chips}>
                {themes.map((theme) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: chosen === theme }}
                    key={theme}
                    onPress={() => setTopic(theme)}
                    style={({ pressed }) => [
                      styles.chip,
                      chosen === theme && styles.chipActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.chipText, chosen === theme && styles.chipTextActive]}>
                      {theme}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <TextInput
              accessibilityLabel={`Topic for a new ${level} deck`}
              onChangeText={setTopic}
              placeholder="Topic, e.g. at the market"
              placeholderTextColor="#79838C"
              style={styles.input}
              value={topic}
            />
            <View style={styles.buttonRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !chosen || aiBusy || !aiAvailable }}
                disabled={!chosen || aiBusy || !aiAvailable}
                onPress={() => {
                  onCreateAiDeck(level, chosen);
                  setTopic('');
                }}
                style={({ pressed }) => [
                  styles.primary,
                  styles.grow,
                  (!chosen || aiBusy || !aiAvailable) && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {aiBusy ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Sparkles color="#FFFFFF" size={17} strokeWidth={2.4} />
                )}
                <Text style={styles.primaryText}>
                  {aiBusy ? 'Writing words…' : `AI: ${DECK_SIZE} ${level} words`}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !chosen }}
                disabled={!chosen}
                onPress={() => {
                  onCreateDeck(level, chosen);
                  setTopic('');
                }}
                style={({ pressed }) => [
                  styles.secondary,
                  styles.grow,
                  !chosen && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Plus color="#17212B" size={17} strokeWidth={2.4} />
                <Text style={styles.secondaryText}>Empty deck</Text>
              </Pressable>
            </View>
            <Text style={styles.hint}>
              {aiAvailable
                ? `The AI writes ${DECK_SIZE} words at ${level} on this topic. You can add more cards to the deck afterwards.`
                : 'AI decks need the online account; you can still make an empty deck.'}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.panel}>
      <View style={styles.levelHeader}>
        <Layers color="#1F5E59" size={22} strokeWidth={2.4} />
        <View style={styles.previewCopy}>
          <Text style={styles.title}>Your {languageName} decks</Text>
          <Text style={styles.text}>Choose a level, then a deck.</Text>
        </View>
      </View>

      {unsorted ? (
        <OrganizeBanner organize={organize} onOrganize={onOrganize} aiAvailable={aiAvailable} />
      ) : null}

      <View style={styles.grid}>
        {groups.map((group) => {
          const colors = LEVEL_COLORS[group.level];
          const empty = !group.decks.length;
          const allCards = group.decks.flatMap((deck) => deck.cards);
          const holdsSelected = group.decks.some((deck) => deck.id === selectedDeckId);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${levelTitle(group.level)}, ${group.decks.length} decks`}
              key={group.level}
              onPress={() => onOpenLevel(group.level)}
              style={({ pressed }) => [
                styles.levelTile,
                tileWidth,
                empty && styles.levelTileEmpty,
                holdsSelected && { borderColor: colors.solid, backgroundColor: colors.soft },
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.levelTileTop}>
                <LevelBadge level={group.level} />
                {allCards.length ? (
                  <MasteryRing percent={deckMastery(allCards).percent} size={30} />
                ) : null}
              </View>
              <Text style={styles.deckName}>
                {group.level === 'unsorted' ? 'Not sorted' : LEVEL_NAMES[group.level]}
              </Text>
              <Text style={styles.count}>
                {empty
                  ? 'Start a deck'
                  : `${group.decks.length} deck${group.decks.length === 1 ? '' : 's'} · ${group.cardCount} words`}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {organize.canUndo ? (
        <Pressable
          accessibilityRole="button"
          onPress={onUndoOrganize}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <RotateCcw color="#52606D" size={15} strokeWidth={2.4} />
          <Text style={styles.undoText}>Undo organizing into levels</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function OrganizeBanner({
  organize,
  onOrganize,
  aiAvailable,
}: {
  organize: OrganizeState;
  onOrganize: () => void;
  aiAvailable: boolean;
}) {
  return (
    <View style={styles.banner}>
      <Text style={styles.previewTitle}>Some decks are not in a level yet</Text>
      <Text style={styles.text}>
        The AI sorts each card by level and topic into decks of up to {DECK_SIZE}{' '}
        words. Your progress on every card is kept, and you see the result before
        anything changes.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: organize.busy || !aiAvailable }}
        disabled={organize.busy || !aiAvailable}
        onPress={onOrganize}
        style={({ pressed }) => [
          styles.primary,
          (organize.busy || !aiAvailable) && styles.disabled,
          pressed && styles.pressed,
        ]}
      >
        {organize.busy ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Sparkles color="#FFFFFF" size={17} strokeWidth={2.4} />
        )}
        <Text style={styles.primaryText}>
          {organize.busy ? organize.progress || 'Sorting cards…' : 'Organize into levels'}
        </Text>
      </Pressable>
      {!aiAvailable ? (
        <Text style={styles.hint}>Sign in to the online account to use this.</Text>
      ) : null}
    </View>
  );
}

function LevelBadge({ level, size = 40 }: { level: LevelKey; size?: number }) {
  const colors = LEVEL_COLORS[level];
  return (
    <View
      style={[
        styles.badge,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.solid },
      ]}
    >
      <Text style={[styles.badgeText, { fontSize: size > 42 ? 17 : 15 }]}>
        {level === 'unsorted' ? '?' : level}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderColor: '#DEDBD3',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FFFFFF',
    padding: 15,
    gap: 13,
  },
  title: { color: '#17212B', fontSize: 19, fontWeight: '900' },
  sectionTitle: { color: '#17212B', fontSize: 16, fontWeight: '900' },
  text: { color: '#52606D', fontSize: 14, lineHeight: 21 },
  hint: { color: '#6B7580', fontSize: 13, lineHeight: 19 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  levelHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  levelTile: {
    minHeight: 112,
    borderColor: '#D3D0C8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FBFAF7',
    gap: 4,
    padding: 12,
  },
  levelTileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  levelTileEmpty: { borderStyle: 'dashed', backgroundColor: '#FFFFFF' },
  deckTile: {
    minHeight: 82,
    borderColor: '#D3D0C8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FBFAF7',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
  },
  deckName: { color: '#17212B', fontSize: 16, fontWeight: '900' },
  count: { color: '#52606D', fontSize: 13, fontWeight: '700' },
  badge: { alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontWeight: '900' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 32 },
  backText: { color: '#1F5E59', fontSize: 14, fontWeight: '900' },
  undoText: { color: '#52606D', fontSize: 13, fontWeight: '800' },
  create: { borderTopColor: '#ECE9E2', borderTopWidth: 1, paddingTop: 13, gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderColor: '#D3D0C8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FBFAF7',
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  chipActive: { borderColor: '#24706A', backgroundColor: '#DFF1EC' },
  chipText: { color: '#52606D', fontSize: 14, fontWeight: '800' },
  chipTextActive: { color: '#1F5E59' },
  input: {
    minHeight: 48,
    borderColor: '#D3D0C8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FBFAF7',
    color: '#17212B',
    fontSize: 16,
    paddingHorizontal: 12,
  },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  grow: { flexGrow: 1, flexBasis: 150 },
  primary: {
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: '#1F5E59',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  secondary: {
    minHeight: 48,
    borderColor: '#D3D0C8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  secondaryText: { color: '#17212B', fontSize: 15, fontWeight: '900' },
  banner: {
    borderColor: '#E8D9B8',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FBF5E8',
    padding: 12,
    gap: 9,
  },
  previewGroup: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  previewCopy: { flex: 1, gap: 3 },
  previewTitle: { color: '#17212B', fontSize: 15, fontWeight: '900' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
});
