import * as Haptics from 'expo-haptics';
import BookOpen from 'lucide-react-native/icons/book-open';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import GraduationCap from 'lucide-react-native/icons/graduation-cap';
import Play from 'lucide-react-native/icons/play';
import Zap from 'lucide-react-native/icons/zap';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ActivityEvent } from '../../lib/engagement';
import type { Grade } from '../../lib/learning';
import { buildHistoryEntry, scoreAttempts } from '../assessment';
import { curriculumFor, goalsForLevel } from '../curriculum';
import {
  buildLearnerModel,
  levelUpSuggestion,
  supportFor,
} from '../learnerModel';
import { chooseAdaptiveGoal, createLesson, planLesson, type PlannerCard } from '../planner';
import {
  activeLessonFor,
  addLesson,
  createProgress,
  recordHistory,
  setLevel,
} from '../state';
import { loadTutorState, updateTutorState, useTutorState } from '../tutorStore';
import { STAGES, type CefrLevel, type LessonRating, type NewWord } from '../types';
import { Body, Button, Card, Chip, colors, Eyebrow, Row, styles as kit, Title } from './kit';
import LearnerProfile from './LearnerProfile';
import LessonFlow from './LessonFlow';
import { TUTOR_BUILD } from '../version';

/** Levels with curriculum content today (A1–B1); more arrive in Phase 5. */
const OFFERED_LEVELS: CefrLevel[] = ['A1', 'A2', 'B1'];

function lessonId() {
  return `lesson-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export default function TutorLessonScreen({
  languageId,
  languageName,
  motherTongue,
  deckId,
  deckName,
  cards,
  canUseAi,
  onPlay,
  speakingText,
  onQuickQuiz,
  quickQuizSize,
  deckPicker,
  onApplyCardGrades,
  onAddWords,
  onRecordActivity,
  onNotice,
}: {
  languageId: string;
  languageName: string;
  motherTongue: string;
  deckId: string;
  deckName: string;
  cards: PlannerCard[];
  canUseAi: boolean;
  onPlay: (text: string) => void;
  speakingText: string;
  onQuickQuiz: () => void;
  quickQuizSize: number;
  deckPicker: ReactNode;
  onApplyCardGrades: (deckId: string, grades: Map<string, Grade>) => void;
  onAddWords: (deckId: string, words: NewWord[]) => void;
  onRecordActivity: (event: ActivityEvent) => void;
  onNotice: (message: string) => void;
}) {
  const { state, ready, generation } = useTutorState();
  const [open, setOpen] = useState(false);
  const [goalId, setGoalId] = useState('');
  const [showGoals, setShowGoals] = useState(false);

  useEffect(() => {
    void loadTutorState();
  }, []);

  const level = state.levels[languageId] ?? 'A1';
  const active = activeLessonFor(state, deckId);
  const progress = active ? state.progress[active.id] ?? createProgress(active.id) : null;
  const history = useMemo(
    () => state.history.filter((entry) => entry.languageId === languageId),
    [state.history, languageId],
  );
  const curriculum = useMemo(() => curriculumFor(languageName), [languageName]);
  const goals = useMemo(() => goalsForLevel(curriculum, level), [curriculum, level]);
  // Rebuilt from stored evidence whenever history or the deck changes; cheap
  // at this scale and never out of sync with what was recorded.
  const model = useMemo(
    () => buildLearnerModel({ history: state.history, languageId, languageName, cards }),
    [state.history, languageId, languageName, cards],
  );
  const suggestion = useMemo(
    () => chooseAdaptiveGoal(curriculum, level, history, model),
    [curriculum, level, history, model],
  );
  const suggested = suggestion.goal;
  const chosenByLearner = goals.find((item) => item.id === goalId && item.id !== suggested.id);
  const goal = chosenByLearner ?? suggested;
  const support = supportFor(model);
  const levelUp = levelUpSuggestion(model, level);

  // Opening another deck or language returns to the overview.
  useEffect(() => {
    setOpen(false);
    setGoalId('');
  }, [deckId, languageId]);

  function start() {
    if (!cards.length) return;
    const plan = planLesson({
      cards,
      languageName,
      level,
      history,
      model,
      // Only an explicit choice overrides the planner, so its reasons (e.g.
      // revisiting a weak topic) are kept for the suggested lesson.
      goalId: chosenByLearner?.id,
    });
    const lesson = createLesson({
      plan,
      cards,
      id: lessonId(),
      languageId,
      languageName,
      motherTongue,
      deckId,
    });
    updateTutorState((current) => addLesson(current, lesson));
    setGoalId('');
    setShowGoals(false);
    setOpen(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }

  function abandon() {
    if (!active || !progress) return;
    const now = new Date().toISOString();
    updateTutorState((current) =>
      recordHistory(
        current,
        buildHistoryEntry(active, progress, { difficulty: '', enjoyment: '' }, now, 'abandoned'),
      ),
    );
    setOpen(false);
  }

  const applyWarmup = useCallback(
    (grades: Map<string, Grade>) => {
      if (active) onApplyCardGrades(active.deckId, grades);
    },
    [active, onApplyCardGrades],
  );

  function complete(rating: LessonRating, words: NewWord[]) {
    if (!active || !progress) return;
    const now = new Date().toISOString();
    const score = scoreAttempts(progress.attempts);

    updateTutorState((current) =>
      recordHistory(current, buildHistoryEntry(active, progress, rating, now)),
    );
    if (words.length) onAddWords(active.deckId, words);
    onRecordActivity({
      units: Math.max(1, score.total),
      xp: 20 + score.independent * 5,
      lessonCompleted: true,
      perfectLesson: score.total > 0 && score.independent === score.total,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onNotice(
      words.length
        ? `Lesson saved. ${words.length} new word${words.length === 1 ? '' : 's'} added to ${deckName}.`
        : 'Lesson saved.',
    );
    setOpen(false);
  }

  if (!ready) {
    return (
      <View style={local.center}>
        <ActivityIndicator color={colors.teal} />
      </View>
    );
  }

  if (open && active && progress) {
    return (
      <LessonFlow
        generation={generation[active.id] ?? null}
        lesson={active}
        online={canUseAi}
        onApplyWarmup={applyWarmup}
        onComplete={complete}
        onPause={() => setOpen(false)}
        onPlay={onPlay}
        progress={progress}
        speakingText={speakingText}
      />
    );
  }

  const stage = progress ? STAGES[Math.min(progress.stageIndex, STAGES.length - 1)] : null;

  return (
    <View style={local.stack}>
      {active && progress && stage ? (
        <Card tone="teal">
          <Eyebrow>CONTINUE WHERE YOU STOPPED</Eyebrow>
          <Title>{active.goal.canDo}</Title>
          <Body muted>{`Step ${progress.stageIndex + 1} of ${STAGES.length} · ${stage.label}`}</Body>
          <Button icon={Play} kind="accent" label="Resume lesson" onPress={() => setOpen(true)} />
          <Button compact kind="quiet" label="Drop it and start a new lesson" onPress={abandon} />
        </Card>
      ) : (
        <Card tone="teal">
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Eyebrow>{goal.id === suggested.id ? "TODAY'S LESSON" : 'CHOSEN LESSON'}</Eyebrow>
              <Title>{goal.canDo}</Title>
            </View>
            <View style={local.levelBadge}>
              <Text style={local.levelBadgeText}>{goal.level}</Text>
            </View>
          </Row>
          <Body muted>{goal.scenario}</Body>
          {!chosenByLearner ? (
            <View style={local.reasons}>
              {suggestion.reasons.map((reason) => (
                <Text key={reason} style={local.reason}>{`• ${reason}`}</Text>
              ))}
              {support === 'more' ? (
                <Text style={local.reason}>• Recent lessons were demanding, so this one gives more support.</Text>
              ) : support === 'stretch' ? (
                <Text style={local.reason}>• You have been doing very well, so this one asks a bit more of you.</Text>
              ) : null}
            </View>
          ) : null}
          <Row wrap>
            {goal.grammar.map((point) => (
              <Text key={point.id} style={local.tag}>{point.label}</Text>
            ))}
          </Row>
          <Body muted>
            {`~20 min · uses words from “${deckName}” · ${goal.taskKind === 'roleplay' ? 'ends with a conversation' : 'ends with a short text you write'}`}
          </Body>

          <Button
            disabled={!cards.length || !canUseAi}
            icon={Play}
            kind="accent"
            label="Start lesson"
            onPress={start}
          />
          {!cards.length ? (
            <Body muted>Add a few cards to this deck first — lessons are built around your words.</Body>
          ) : !canUseAi ? (
            <Body muted>Guided lessons need the AI connection. Quick quiz below works offline.</Body>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showGoals }}
            onPress={() => setShowGoals((value) => !value)}
            style={({ pressed }) => [local.disclosure, pressed && kit.pressed]}
          >
            <GraduationCap color={colors.muted} size={18} />
            <Text style={local.disclosureText}>{`Level ${level} · choose another goal`}</Text>
            {showGoals ? <ChevronUp color={colors.muted} size={18} /> : <ChevronDown color={colors.muted} size={18} />}
          </Pressable>
          {showGoals ? (
            <View style={{ gap: 12 }}>
              <View style={{ gap: 7 }}>
                <Text style={local.label}>Your level (your own estimate for now)</Text>
                <Row wrap>
                  {OFFERED_LEVELS.map((option) => (
                    <Chip
                      active={option === level}
                      key={option}
                      label={option}
                      onPress={() => {
                        updateTutorState((current) => setLevel(current, languageId, option));
                        setGoalId('');
                      }}
                    />
                  ))}
                </Row>
              </View>
              <View style={{ gap: 7 }}>
                <Text style={local.label}>Goal</Text>
                {goals.map((item) => {
                  const done = history.some(
                    (entry) => entry.goalId === item.id && entry.status === 'completed',
                  );
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: item.id === goal.id }}
                      key={item.id}
                      onPress={() => setGoalId(item.id)}
                      style={({ pressed }) => [
                        local.goalRow,
                        item.id === goal.id && local.goalRowActive,
                        pressed && kit.pressed,
                      ]}
                    >
                      <Text style={local.goalText}>{item.canDo}</Text>
                      <Text style={local.goalMeta}>{`${item.level}${done ? ' · done' : ''}`}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </Card>
      )}

      <Card>
        <Row>
          <Zap color={colors.accent} size={18} />
          <Eyebrow>QUICK QUIZ</Eyebrow>
        </Row>
        <Body muted>
          {`A fast translation drill on “${deckName}” (up to ${quickQuizSize} questions), followed by listening and speaking. Works without AI.`}
        </Body>
        <Button disabled={!cards.length} icon={BookOpen} label="Start quick quiz" onPress={onQuickQuiz} />
      </Card>

      <LearnerProfile
        level={level}
        levelUp={levelUp}
        model={model}
        onLevelUp={(next) => updateTutorState((current) => setLevel(current, languageId, next))}
      />

      {deckPicker}

      {history.length ? (
        <Card>
          <Eyebrow>RECENT LESSONS</Eyebrow>
          {history
            .slice(-5)
            .reverse()
            .map((entry) => (
              <View key={entry.lessonId} style={local.historyRow}>
                <View style={{ flex: 1 }}>
                  <Text style={local.goalText}>{entry.canDo}</Text>
                  <Text style={local.goalMeta}>
                    {entry.status === 'abandoned'
                      ? `${formatDate(entry.completedAt)} · stopped early`
                      : `${formatDate(entry.completedAt)} · ${entry.itemsIndependent}/${entry.itemsTotal} on your own${
                          entry.taskOverall === 'achieved' ? ' · task achieved' : ''
                        }`}
                  </Text>
                </View>
                <Text style={local.goalMeta}>{entry.level}</Text>
              </View>
            ))}
        </Card>
      ) : null}

      <Text style={local.build}>{TUTOR_BUILD}</Text>
    </View>
  );
}

const local = StyleSheet.create({
  stack: { gap: 16 },
  reasons: { gap: 3 },
  reason: { color: colors.teal, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  build: { color: colors.faint, fontSize: 11, textAlign: 'center' },
  center: { padding: 40, alignItems: 'center' },
  levelBadge: {
    borderRadius: 8,
    backgroundColor: colors.surface,
    borderColor: '#C9DDD7',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  levelBadgeText: { color: colors.teal, fontSize: 14, fontWeight: '900' },
  tag: {
    borderRadius: 8,
    backgroundColor: colors.surface,
    color: colors.inkSoft,
    fontSize: 13,
    fontWeight: '700',
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  disclosure: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  disclosureText: { flex: 1, color: colors.muted, fontSize: 14, fontWeight: '800' },
  label: { color: colors.inkSoft, fontSize: 14, fontWeight: '800' },
  goalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  goalRowActive: { borderColor: colors.tealMid, backgroundColor: colors.tealSoft },
  goalText: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700', lineHeight: 20 },
  goalMeta: { color: colors.muted, fontSize: 13, fontWeight: '700' },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
});
