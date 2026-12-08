import Pause from 'lucide-react-native/icons/pause';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import SkipForward from 'lucide-react-native/icons/skip-forward';
import Volume2 from 'lucide-react-native/icons/volume-2';
import { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { addActiveTime, warmupGrades } from '../assessment';
import { ensureLessonContent } from '../generation';
import { updateProgress } from '../state';
import { updateTutorState, type GenerationStatus } from '../tutorStore';
import type {
  Attempt,
  ChatTurn,
  Lesson,
  LessonProgress,
  LessonRating,
  NewWord,
  TaskFeedback,
} from '../types';
import { STAGES } from '../types';
import ExerciseRunner from './ExerciseRunner';
import { Body, Button, Card, colors, Eyebrow, ProgressBar, Row, Title } from './kit';
import { FocusView, ReadingView, SummaryView, TaskView } from './Stages';
import type { Grade } from '../../lib/learning';

/**
 * One lesson, stage by stage. Every step is written to the tutor store as it
 * happens, so leaving the tab or closing the app resumes at the same point.
 */
export default function LessonFlow({
  lesson,
  progress,
  generation,
  online,
  onPlay,
  speakingText,
  onPause,
  onApplyWarmup,
  onComplete,
}: {
  lesson: Lesson;
  progress: LessonProgress;
  generation: GenerationStatus | null;
  online: boolean;
  onPlay: (text: string) => void;
  speakingText: string;
  onPause: () => void;
  onApplyWarmup: (grades: Map<string, Grade>) => void;
  onComplete: (rating: LessonRating, words: NewWord[]) => void;
}) {
  const lastTick = useRef(Date.now());
  const stage = STAGES[Math.min(progress.stageIndex, STAGES.length - 1)];
  const content = lesson.content;

  // Content is generated while the warm-up runs, so the lesson starts at once.
  useEffect(() => {
    if (!content && online) ensureLessonContent(lesson.id);
  }, [content, online, lesson.id]);

  const save = useCallback(
    (update: (current: LessonProgress) => LessonProgress) => {
      const now = Date.now();
      const tick = lastTick.current;
      lastTick.current = now;
      updateTutorState((state) =>
        updateProgress(state, lesson.id, (current) => ({
          ...update(current),
          activeMs: addActiveTime(current.activeMs, tick, now),
        })),
      );
    },
    [lesson.id],
  );

  const goToStage = useCallback(
    (index: number, skipped = false) => {
      save((current) => ({
        ...current,
        stageIndex: index,
        itemIndex: 0,
        skippedStages: skipped
          ? [...current.skippedStages, STAGES[current.stageIndex].id]
          : current.skippedStages,
      }));
    },
    [save],
  );

  // The warm-up feeds spaced repetition exactly once (decision D1).
  const finishWarmup = useCallback(
    (attempts: Attempt[], skipped: boolean) => {
      if (!progress.warmupApplied) {
        const grades = warmupGrades(attempts);
        if (grades.size) onApplyWarmup(grades);
      }
      save((current) => ({
        ...current,
        warmupApplied: true,
        stageIndex: 1,
        itemIndex: 0,
        skippedStages: skipped ? [...current.skippedStages, 'warmup'] : current.skippedStages,
      }));
    },
    [onApplyWarmup, progress.warmupApplied, save],
  );

  function recordAttempt(attempt: Attempt, itemCount: number, nextStage: number) {
    const attempts = [...progress.attempts, attempt];
    const nextItem = progress.itemIndex + 1;

    if (stage.id === 'warmup' && nextItem >= itemCount) {
      save((current) => ({ ...current, attempts }));
      finishWarmup(attempts, false);
      return;
    }
    save((current) => ({
      ...current,
      attempts,
      ...(nextItem >= itemCount
        ? { stageIndex: nextStage, itemIndex: 0 }
        : { itemIndex: nextItem }),
    }));
  }

  const setChat = useCallback(
    (chat: ChatTurn[]) => save((current) => ({ ...current, chat })),
    [save],
  );
  const setTaskFeedback = useCallback(
    (taskFeedback: TaskFeedback) => save((current) => ({ ...current, taskFeedback })),
    [save],
  );

  // An empty warm-up (e.g. after a deck was emptied) moves straight on.
  useEffect(() => {
    if (stage.id === 'warmup' && !lesson.warmup.length) finishWarmup([], false);
  }, [stage.id, lesson.warmup.length, finishWarmup]);

  function skipStage() {
    if (stage.id === 'warmup') finishWarmup(progress.attempts, true);
    else goToStage(progress.stageIndex + 1, true);
  }

  const needsContent = stage.id !== 'warmup' && !content;

  return (
    <View style={local.stack}>
      <View style={local.header}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Eyebrow>{`STEP ${progress.stageIndex + 1} OF ${STAGES.length} · ${stage.label.toUpperCase()}`}</Eyebrow>
            <Text numberOfLines={2} style={local.goal}>{lesson.goal.canDo}</Text>
          </View>
          <Button compact icon={Pause} kind="quiet" label="Pause" onPress={onPause} />
        </Row>
        <View style={local.stepper} accessibilityLabel={`Stage ${progress.stageIndex + 1} of ${STAGES.length}`}>
          {STAGES.map((item, index) => (
            <View
              key={item.id}
              style={[
                local.step,
                index < progress.stageIndex && local.stepDone,
                index === progress.stageIndex && local.stepCurrent,
                progress.skippedStages.includes(item.id) && local.stepSkipped,
              ]}
            />
          ))}
        </View>
      </View>

      {progress.stageIndex === 0 && progress.itemIndex === 0 && progress.attempts.length === 0 ? (
        <Card tone="teal">
          <Eyebrow>TODAY'S GOAL</Eyebrow>
          <Title>{lesson.objective}</Title>
          <Body muted>
            About 20 minutes: warm-up, reading, language focus, practice, a short story to listen to and a summary.
          </Body>
        </Card>
      ) : null}

      {needsContent ? (
        <GeneratingCard
          generation={generation}
          online={online}
          onPause={onPause}
          onRetry={() => ensureLessonContent(lesson.id)}
        />
      ) : (
        <StageBody
          lesson={lesson}
          progress={progress}
          online={online}
          onPlay={onPlay}
          speakingText={speakingText}
          stageId={stage.id}
          recordAttempt={recordAttempt}
          goToStage={goToStage}
          setChat={setChat}
          setTaskFeedback={setTaskFeedback}
          onComplete={onComplete}
          startQuestions={() => save((current) => ({ ...current, itemIndex: 1 }))}
          showStoryText={() => save((current) => ({ ...current, storyTextShown: true }))}
        />
      )}

      {stage.id !== 'summary' && !needsContent ? (
        <Button
          compact
          icon={SkipForward}
          kind="quiet"
          label={`Skip the ${stage.label.toLowerCase()}`}
          onPress={skipStage}
        />
      ) : null}
    </View>
  );
}

function StageBody({
  lesson,
  progress,
  online,
  onPlay,
  speakingText,
  stageId,
  recordAttempt,
  goToStage,
  setChat,
  setTaskFeedback,
  onComplete,
  startQuestions,
  showStoryText,
}: {
  startQuestions: () => void;
  showStoryText: () => void;
  lesson: Lesson;
  progress: LessonProgress;
  online: boolean;
  onPlay: (text: string) => void;
  speakingText: string;
  stageId: (typeof STAGES)[number]['id'];
  recordAttempt: (attempt: Attempt, itemCount: number, nextStage: number) => void;
  goToStage: (index: number) => void;
  setChat: (chat: ChatTurn[]) => void;
  setTaskFeedback: (feedback: TaskFeedback) => void;
  onComplete: (rating: LessonRating, words: NewWord[]) => void;
}) {
  const content = lesson.content;

  if (stageId === 'warmup') {
    const item = lesson.warmup[progress.itemIndex];
    if (!item) return null;
    return (
      <>
        <ItemCounter index={progress.itemIndex} total={lesson.warmup.length} label="Warm-up" />
        <ExerciseRunner
          item={{
            id: item.id,
            type: 'warmup',
            instruction: '',
            prompt: item.prompt,
            options: [],
            answer: item.answer,
            alternatives: [],
            translation: '',
            hint: '',
            explanation: '',
            grammarId: '',
            targetWord: item.direction === 'to-native' ? item.prompt : item.answer,
            cardId: item.cardId,
          }}
          lesson={lesson}
          online={online}
          onDone={(attempt) => recordAttempt(attempt, lesson.warmup.length, 1)}
          promptLabel={
            item.direction === 'to-native'
              ? `What does it mean in ${lesson.motherTongue}?`
              : `Say it in ${lesson.languageName}`
          }
          stage="warmup"
        />
      </>
    );
  }

  if (!content) return null;

  if (stageId === 'input') {
    if (progress.itemIndex === 0) {
      return (
        <ReadingView
          input={content.input}
          lesson={lesson}
          onDone={startQuestions}
          onPlay={onPlay}
          speakingText={speakingText}
        />
      );
    }
    const question = content.input.questions[progress.itemIndex - 1];
    if (!question) return null;
    return (
      <>
        <ItemCounter
          index={progress.itemIndex - 1}
          total={content.input.questions.length}
          label="Comprehension"
        />
        <ExerciseRunner
          item={question}
          lesson={lesson}
          online={online}
          onDone={(attempt) =>
            // Item 0 is the reading itself, so questions occupy 1..n.
            recordAttempt(attempt, content.input.questions.length + 1, 2)
          }
          promptLabel="About the text"
          stage="input"
        />
      </>
    );
  }

  if (stageId === 'focus') {
    return <FocusView focus={content.focus} onDone={() => goToStage(3)} onPlay={onPlay} />;
  }

  if (stageId === 'practice') {
    const exercise = content.practice[progress.itemIndex];
    if (!exercise) return null;
    return (
      <>
        <ItemCounter index={progress.itemIndex} total={content.practice.length} label="Practice" />
        <ExerciseRunner
          item={exercise}
          lesson={lesson}
          online={online}
          onDone={(attempt) => recordAttempt(attempt, content.practice.length, 4)}
          onPlay={onPlay}
          stage="practice"
        />
      </>
    );
  }

  if (stageId === 'task' && content.story) {
    const story = content.story;
    const textShown = Boolean(progress.storyTextShown);
    if (progress.itemIndex === 0) {
      return (
        <ReadingView
          input={story}
          lesson={lesson}
          onDone={startQuestions}
          onPlay={onPlay}
          onShowText={showStoryText}
          speakingText={speakingText}
          story
          textShown={textShown}
        />
      );
    }
    const question = story.questions[progress.itemIndex - 1];
    if (!question) return null;
    return (
      <>
        <ItemCounter
          index={progress.itemIndex - 1}
          total={story.questions.length}
          label={textShown ? 'Story questions' : 'Story questions · by ear'}
        />
        <ExerciseRunner
          item={question}
          lesson={lesson}
          online={online}
          onDone={(attempt) => recordAttempt(attempt, story.questions.length + 1, 5)}
          promptLabel="About the story"
          // Answered without having seen the text = listening comprehension.
          skill={textShown ? 'reading' : 'listening'}
          stage="task"
        />
        <Button
          compact
          icon={Volume2}
          kind="quiet"
          label="Listen to the story again"
          onPress={() => onPlay(story.lines.map((line) => line.text).join(' '))}
        />
      </>
    );
  }

  if (stageId === 'task') {
    // Lessons generated before stories still end with their conversation.
    return (
      <TaskView
        lesson={lesson}
        online={online}
        onChat={setChat}
        onDone={() => goToStage(5)}
        onFeedback={setTaskFeedback}
        onPlay={onPlay}
        progress={progress}
      />
    );
  }

  return <SummaryView lesson={lesson} onFinish={onComplete} progress={progress} />;
}

function ItemCounter({ index, total, label }: { index: number; total: number; label: string }) {
  return (
    <View style={{ gap: 7 }}>
      <Text style={local.counter}>{`${label} · ${Math.min(index + 1, total)} of ${total}`}</Text>
      <ProgressBar value={total ? index / total : 0} />
    </View>
  );
}

function GeneratingCard({
  generation,
  online,
  onRetry,
  onPause,
}: {
  generation: GenerationStatus | null;
  online: boolean;
  onRetry: () => void;
  onPause: () => void;
}) {
  if (!online) {
    return (
      <Card>
        <Title>Waiting for the connection</Title>
        <Body muted>
          The rest of this lesson is written by the AI tutor, which is not available right now. Your progress is saved — come back to it later, or practise with Quick quiz meanwhile.
        </Body>
        <Button kind="primary" label="Back to lessons" onPress={onPause} />
      </Card>
    );
  }

  if (generation?.status === 'error') {
    return (
      <Card>
        <Title>The lesson could not be prepared</Title>
        <Body muted>{generation.message}</Body>
        <Button icon={RotateCcw} kind="primary" label="Try again" onPress={onRetry} />
        <Button kind="quiet" label="Back to lessons" onPress={onPause} />
      </Card>
    );
  }

  return (
    <Card tone="soft">
      <Row>
        <ActivityIndicator color={colors.teal} />
        <Title>Writing your lesson…</Title>
      </Row>
      <Body muted>
        The tutor is preparing a text, exercises and a short story around today’s goal and your words. This usually takes under a minute.
      </Body>
    </Card>
  );
}

const local = StyleSheet.create({
  stack: { gap: 14 },
  header: { gap: 10 },
  goal: { color: colors.ink, fontSize: 18, fontWeight: '900', lineHeight: 24, marginTop: 2 },
  stepper: { flexDirection: 'row', gap: 5 },
  step: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.track },
  stepDone: { backgroundColor: colors.tealMid },
  stepCurrent: { backgroundColor: colors.accent },
  stepSkipped: { backgroundColor: colors.lineStrong },
  counter: { color: colors.muted, fontSize: 13, fontWeight: '800' },
});
