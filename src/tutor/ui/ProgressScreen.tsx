import { useEffect, useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { curriculumFor } from '../curriculum';
import { buildLearnerModel, SKILLS, type Mastery } from '../learnerModel';
import {
  canDoMap,
  frequentMistakes,
  levelCoverage,
  vocabularyCounts,
  weeklyTrend,
  type CanDoStatus,
  type VocabularyCard,
} from '../progress';
import { loadTutorState, useTutorState } from '../tutorStore';
import type { Skill } from '../types';
import { Body, Card, colors, Eyebrow, Row, rtlStyle, Title } from './kit';

/**
 * The Progress tab (brief §12): progress as abilities and skills, not only
 * cards and points. Everything is derived from recorded evidence; areas
 * without enough of it say so rather than showing a guess.
 */

const SKILL_LABELS: Record<Skill, string> = {
  vocabulary: 'Vocabulary',
  grammar: 'Grammar',
  reading: 'Reading',
  writing: 'Writing',
  fluency: 'Conversation',
  listening: 'Listening',
  speaking: 'Speaking',
};

const STATUS: Record<CanDoStatus, { label: string; color: string; background: string }> = {
  not_started: { label: 'Not started', color: colors.muted, background: '#EEF0F2' },
  learning: { label: 'Learning', color: colors.warning, background: colors.accentSoft },
  practicing: { label: 'Practicing', color: '#2F5D8A', background: '#E3EDF7' },
  achieved: { label: 'Achieved', color: colors.teal, background: colors.tealSoft },
  needs_review: { label: 'Needs review', color: colors.danger, background: colors.dangerSoft },
};

function formatDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export default function ProgressScreen({
  languageId,
  languageName,
  cards,
  practiceByDay,
}: {
  languageId: string;
  languageName: string;
  /** Every card of the language, from all decks. */
  cards: VocabularyCard[];
  practiceByDay: Record<string, number>;
}) {
  const { state, ready } = useTutorState();
  useEffect(() => {
    void loadTutorState();
  }, []);

  const history = useMemo(
    () => state.history.filter((entry) => entry.languageId === languageId),
    [state.history, languageId],
  );
  const model = useMemo(
    () => buildLearnerModel({ history: state.history, languageId, languageName, cards }),
    [state.history, languageId, languageName, cards],
  );
  const level = state.levels[languageId] ?? 'A1';
  const items = useMemo(
    () => canDoMap({ goals: curriculumFor(languageName), history, model }),
    [languageName, history, model],
  );
  const coverage = levelCoverage(items);
  const words = vocabularyCounts(cards, model);
  const mistakes = frequentMistakes(history, languageName);
  const weeks = weeklyTrend({ history, practiceByDay });
  const completed = history.filter((entry) => entry.status === 'completed');
  const achieved = items.filter((item) => item.status === 'achieved').length;

  if (!ready) {
    return (
      <View style={{ padding: 40, alignItems: 'center' }}>
        <ActivityIndicator color={colors.teal} />
      </View>
    );
  }

  return (
    <View style={local.stack}>
      {/* Level and abilities ------------------------------------------- */}
      <Card tone="night">
        <Eyebrow light>{`${languageName.toUpperCase()} · WORKING LEVEL`}</Eyebrow>
        <Title light>{`${level} · ${achieved} abilit${achieved === 1 ? 'y' : 'ies'} achieved`}</Title>
        <View style={{ gap: 8 }}>
          {coverage.map((row) => (
            <View key={row.level} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={local.lightLabel}>{row.level}</Text>
                <Text style={local.lightLabel}>{`${row.achieved} of ${row.total}`}</Text>
              </Row>
              <View style={local.darkTrack}>
                <View
                  style={[
                    local.lightFill,
                    { width: `${row.total ? (row.achieved / row.total) * 100 : 0}%` },
                  ]}
                />
              </View>
            </View>
          ))}
        </View>
        <Body light>
          Your level is your own choice in the Lesson tab. These figures are the app's internal estimate, not a certificate.
        </Body>
      </Card>

      {/* Can-do map ----------------------------------------------------- */}
      <Card>
        <Eyebrow>WHAT YOU CAN DO</Eyebrow>
        <Body muted>
          An ability counts as achieved once you have shown it on your own — most lesson answers and the closing story (or, in older lessons, the conversation) without help. Finishing the lesson alone is not enough.
        </Body>
        {items.map((item) => {
          const status = STATUS[item.status];
          return (
            <View key={item.goal.id} style={local.canDo}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={local.canDoText}>{item.goal.canDo}</Text>
                <Text style={local.meta}>
                  {`${item.goal.level}${item.lessons ? ` · ${item.lessons} lesson${item.lessons === 1 ? '' : 's'}` : ''} · ${item.reason}`}
                </Text>
              </View>
              <Text style={[local.status, { color: status.color, backgroundColor: status.background }]}>
                {status.label}
              </Text>
            </View>
          );
        })}
      </Card>

      {/* Skills ---------------------------------------------------------- */}
      <Card>
        <Eyebrow>SKILLS</Eyebrow>
        {SKILLS.map((skill) => (
          <MasteryRow key={skill} label={SKILL_LABELS[skill]} mastery={model.skills[skill]} />
        ))}
        <Body muted>
          Shown after at least four answers. Listening and speaking are assessed once audio exercises arrive.
        </Body>
      </Card>

      {/* Grammar ---------------------------------------------------------- */}
      <Card>
        <Eyebrow>GRAMMAR TOPICS</Eyebrow>
        {model.grammar.length ? (
          model.grammar.map((topic) => (
            <MasteryRow key={topic.id} label={topic.label} mastery={topic.mastery} />
          ))
        ) : (
          <Body muted>Topics appear here as lessons practise them.</Body>
        )}
      </Card>

      {/* Vocabulary ------------------------------------------------------- */}
      <Card>
        <Eyebrow>WORDS</Eyebrow>
        <View style={local.statGrid}>
          <Stat label="in your decks" value={words.total} />
          <Stat label="you recognise" value={words.recognised} />
          <Stat label="you recall" value={words.recalled} />
          <Stat label="used on your own" value={words.usedIndependently} />
        </View>
        <Body muted>
          Each word is counted once, from cards and lessons together. "Used on your own" means you produced it unprompted in a conversation or writing task.
        </Body>
      </Card>

      {/* Trends ----------------------------------------------------------- */}
      <Card>
        <Eyebrow>LAST 8 WEEKS</Eyebrow>
        <WeeklyChart weeks={weeks} />
      </Card>

      {/* Mistakes --------------------------------------------------------- */}
      <Card>
        <Eyebrow>FREQUENT MISTAKES</Eyebrow>
        {mistakes.length ? (
          mistakes.map((group) => (
            <View key={group.label} style={local.mistake}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={[local.canDoText, { flex: 1 }]}>{group.label}</Text>
                <Text style={local.meta}>{`${group.count}×`}</Text>
              </Row>
              <Text style={[local.struck, rtlStyle(group.example.response)]}>{group.example.response}</Text>
              <Text style={[local.corrected, rtlStyle(group.example.correction)]}>{group.example.correction}</Text>
            </View>
          ))
        ) : (
          <Body muted>No mistakes recorded yet.</Body>
        )}
      </Card>

      {/* History ---------------------------------------------------------- */}
      <Card>
        <Eyebrow>LESSON HISTORY</Eyebrow>
        {completed.length ? (
          [...completed]
            .reverse()
            .slice(0, 12)
            .map((entry) => (
              <View key={entry.lessonId} style={local.history}>
                <View style={{ flex: 1 }}>
                  <Text style={local.canDoText}>{entry.canDo}</Text>
                  <Text style={local.meta}>
                    {`${formatDate(entry.completedAt)} · ${entry.itemsIndependent}/${entry.itemsTotal} on your own · ${Math.max(1, Math.round(entry.activeMs / 60_000))} min${
                      entry.taskOverall === 'achieved' ? ' · ending done on your own' : ''
                    }`}
                  </Text>
                </View>
                <Text style={local.meta}>{entry.level}</Text>
              </View>
            ))
        ) : (
          <Body muted>Your finished lessons will be listed here.</Body>
        )}
      </Card>
    </View>
  );
}

function MasteryRow({ label, mastery }: { label: string; mastery: Mastery }) {
  const assessed = mastery.score !== null;
  const percent = assessed ? Math.round(mastery.score! * 100) : 0;
  const trend =
    mastery.trend === null ? '' : mastery.trend > 0.1 ? ' ↑' : mastery.trend < -0.1 ? ' ↓' : '';
  return (
    <View style={{ gap: 4 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={[local.label, { flex: 1 }]}>{label}</Text>
        <Text style={[local.meta, assessed && { color: colors.ink }]}>
          {assessed ? `${percent}%${trend}` : 'Not assessed yet'}
        </Text>
      </Row>
      {assessed ? (
        <View style={local.track}>
          <View style={[local.fill, { width: `${percent}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={local.stat}>
      <Text style={local.statValue}>{value}</Text>
      <Text style={local.meta}>{label}</Text>
    </View>
  );
}

/**
 * Practice per week as thin single-hue bars (one series: no legend; the
 * current week carries the only value label). Lesson independence is a
 * separate text row, never a second axis.
 */
function WeeklyChart({ weeks }: { weeks: ReturnType<typeof weeklyTrend> }) {
  const max = Math.max(1, ...weeks.map((week) => week.practice));
  const label = (week: (typeof weeks)[number]) => formatDate(`${week.weekStart}T12:00:00`);

  return (
    <View style={{ gap: 8 }}>
      <Text style={local.label}>Practice per week (cards and lesson answers)</Text>
      <View style={local.chart}>
        {weeks.map((week, index) => {
          const current = index === weeks.length - 1;
          return (
            <View
              accessibilityLabel={`Week of ${label(week)}: ${week.practice} practice items, ${week.lessons} lessons`}
              key={week.weekStart}
              style={local.barColumn}
            >
              {current ? <Text style={local.barValue}>{week.practice}</Text> : null}
              <View
                style={[
                  local.bar,
                  { height: `${(week.practice / max) * 100}%` },
                  !week.practice && local.barEmpty,
                ]}
              />
            </View>
          );
        })}
      </View>
      <View style={local.axisRow}>
        {weeks.map((week) => (
          <Text key={week.weekStart} style={local.axisLabel}>{label(week)}</Text>
        ))}
      </View>
      <Text style={local.label}>Lesson answers on your own</Text>
      <View style={local.axisRow}>
        {weeks.map((week) => (
          <Text key={week.weekStart} style={[local.axisLabel, { color: colors.inkSoft }]}>
            {week.independentRate === null ? '—' : `${Math.round(week.independentRate * 100)}%`}
          </Text>
        ))}
      </View>
    </View>
  );
}

const local = StyleSheet.create({
  stack: { gap: 16 },
  lightLabel: { color: '#E6ECEF', fontSize: 13, fontWeight: '800' },
  darkTrack: { height: 6, borderRadius: 3, backgroundColor: '#33414D', overflow: 'hidden' },
  lightFill: { height: 6, backgroundColor: colors.nightText },
  canDo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  canDoText: { color: colors.ink, fontSize: 15, fontWeight: '700', lineHeight: 20 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  status: {
    borderRadius: 8,
    fontSize: 12,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  label: { color: colors.inkSoft, fontSize: 14, fontWeight: '800' },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.track, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.tealMid },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  stat: {
    flexGrow: 1,
    flexBasis: '45%',
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.line,
    borderWidth: 1,
    padding: 12,
  },
  statValue: { color: colors.ink, fontSize: 24, fontWeight: '900' },
  mistake: { gap: 2, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line },
  struck: { color: colors.danger, fontSize: 14, textDecorationLine: 'line-through' },
  corrected: { color: colors.teal, fontSize: 15, fontWeight: '800' },
  history: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  chart: {
    height: 110,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.lineStrong,
  },
  barColumn: { flex: 1, height: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: {
    width: '60%',
    maxWidth: 22,
    minHeight: 2,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    backgroundColor: colors.tealMid,
  },
  barEmpty: { backgroundColor: colors.track },
  barValue: { color: colors.ink, fontSize: 12, fontWeight: '800', marginBottom: 2 },
  axisRow: { flexDirection: 'row', gap: 6 },
  axisLabel: { flex: 1, textAlign: 'center', color: colors.faint, fontSize: 10, fontWeight: '700' },
});
