import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Check from 'lucide-react-native/icons/check';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import Flag from 'lucide-react-native/icons/flag';
import Send from 'lucide-react-native/icons/send';
import Volume2 from 'lucide-react-native/icons/volume-2';
import X from 'lucide-react-native/icons/x';
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { normalizeAnswer } from '../../lib/learning';
import { getTaskFeedback, nextTutorTurn } from '../api';
import {
  collectErrors,
  recommendNext,
  RECOMMENDATION_TEXT,
  scoreAttempts,
} from '../assessment';
import type {
  ChatTurn,
  GlossEntry,
  Lesson,
  LessonContent,
  LessonProgress,
  LessonRating,
  NewWord,
  TaskFeedback,
} from '../types';
import {
  Body,
  Button,
  Card,
  Chip,
  colors,
  Eyebrow,
  Row,
  rtlStyle,
  styles as kit,
  Title,
} from './kit';
import { buildGlossIndex, lookupGloss, stripToken } from '../gloss';
import TargetTextInput from './TargetTextInput';

// ------------------------------------------------------------------ reading

/** Splits stories into paragraphs: a line marked `paragraph` starts one. */
function paragraphsOf(lines: LessonContent['input']['lines']) {
  const groups: number[][] = [];
  lines.forEach((line, index) => {
    if (!groups.length || line.paragraph) groups.push([]);
    groups[groups.length - 1].push(index);
  });
  return groups;
}

export function ReadingView({
  lesson,
  input,
  onPlay,
  speakingText,
  onDone,
  story = false,
  textShown = true,
  onShowText,
}: {
  lesson: Lesson;
  input: LessonContent['input'];
  onPlay: (text: string) => void;
  speakingText: string;
  onDone: () => void;
  /**
   * Story mode (the lesson's closing stage): a "listen to the whole story"
   * button, and the text starts hidden so the learner can listen first.
   */
  story?: boolean;
  textShown?: boolean;
  onShowText?: () => void;
}) {
  const [shownLines, setShownLines] = useState<number[]>([]);
  const [showAll, setShowAll] = useState(false);
  const wholeText = input.lines.map((line) => line.text).join(' ');
  const [selected, setSelected] = useState<{ line: number; token: number } | null>(null);

  const [shownParagraphs, setShownParagraphs] = useState<number[]>([]);
  // From A2 up a story reads as paragraphs (A1 keeps one sentence a line,
  // each with its own translation); reading texts and dialogues stay lines.
  const paragraphs = useMemo(() => paragraphsOf(input.lines), [input.lines]);
  const asParagraphs =
    story && (lesson.level !== 'A1' || input.lines.some((line) => line.paragraph));

  // Glossary first, then deck words, so known words can be checked too.
  const glossIndex = useMemo(
    () =>
      buildGlossIndex([
        ...(input.glossary as GlossEntry[]),
        ...lesson.targetWords.map((word) => ({
          form: word.term,
          lemma: word.term,
          translation: word.translation,
          note: 'From your deck',
        })),
      ]),
    [input.glossary, lesson.targetWords],
  );

  const selectedGloss = (() => {
    if (!selected) return null;
    const token = input.lines[selected.line]?.text.split(/\s+/).filter(Boolean)[selected.token] ?? '';
    return { word: stripToken(token), match: lookupGloss(glossIndex, token) };
  })();

  const toggle = (list: number[], value: number) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const renderTokens = (lineIndex: number) => {
    const tokens = input.lines[lineIndex].text.split(/\s+/).filter(Boolean);
    return tokens.map((token, tokenIndex) => {
      const active = selected?.line === lineIndex && selected.token === tokenIndex;
      return (
        <Fragment key={`${lineIndex}-${tokenIndex}`}>
          <Text
            accessibilityRole="button"
            onPress={() => setSelected(active ? null : { line: lineIndex, token: tokenIndex })}
            style={active ? local.tokenActive : undefined}
          >
            {token}
          </Text>
          {tokenIndex < tokens.length - 1 ? ' ' : ''}
        </Fragment>
      );
    });
  };

  const glossBox = () => {
    if (!selectedGloss) return null;
    const entry = selectedGloss.match?.entry;
    const base = entry?.lemma || entry?.form || '';
    const showBase = entry && normalizeAnswer(base) !== normalizeAnswer(selectedGloss.word);
    return (
      <View style={local.gloss}>
        <Text style={local.glossWord}>
          {selectedGloss.word}
          {showBase ? `  ·  ${selectedGloss.match?.approximate ? 'a form of ' : ''}${base}` : ''}
        </Text>
        <Text style={[local.glossTranslation, rtlStyle(entry?.translation ?? '')]}>
          {entry?.translation ??
            (asParagraphs
              ? 'No gloss for this word — reveal the paragraph translation.'
              : 'No gloss for this word — reveal the line translation.')}
        </Text>
        {entry?.note ? (
          <Text style={[local.glossNote, rtlStyle(entry.note)]}>{entry.note}</Text>
        ) : null}
      </View>
    );
  };

  return (
    <View style={local.stack}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Eyebrow>{story ? 'STORY' : input.kind === 'dialogue' ? 'DIALOGUE' : 'READING'}</Eyebrow>
            {input.title ? <Title>{input.title}</Title> : null}
          </View>
          {textShown ? (
            <Button
              compact
              icon={showAll ? EyeOff : Eye}
              kind="quiet"
              label={showAll ? 'Hide translations' : 'Translations'}
              onPress={() => setShowAll((value) => !value)}
            />
          ) : null}
        </Row>

        {story ? (
          <Button
            icon={Volume2}
            kind="primary"
            label={speakingText === wholeText ? 'Preparing the voice…' : 'Listen to the whole story'}
            loading={speakingText === wholeText}
            onPress={() => onPlay(wholeText)}
          />
        ) : null}

        {!textShown ? (
          <View style={{ gap: 10 }}>
            <Body muted>
              Listen first and try to follow the story by ear. Questions you answer without having seen the text count as listening practice.
            </Body>
            <Button icon={Eye} label="Show the text" onPress={() => onShowText?.()} />
          </View>
        ) : (
          <Body muted>Tap any word for its meaning. Try to understand before revealing a translation.</Body>
        )}

        {textShown && asParagraphs
          ? paragraphs.map((lineIndexes, paragraphIndex) => {
              const open = showAll || shownParagraphs.includes(paragraphIndex);
              const text = lineIndexes.map((index) => input.lines[index].text).join(' ');
              const translation = lineIndexes
                .map((index) => input.lines[index].translation)
                .filter(Boolean)
                .join(' ');
              return (
                <View key={paragraphIndex} style={local.line}>
                  <View style={local.lineHead}>
                    <Text style={local.speaker}>
                      {paragraphs.length > 1 ? `Paragraph ${paragraphIndex + 1}` : ''}
                    </Text>
                    <Row>
                      <Pressable
                        accessibilityLabel="Listen to this paragraph"
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={() => onPlay(text)}
                      >
                        {speakingText === text ? (
                          <ActivityIndicator color={colors.teal} size="small" />
                        ) : (
                          <Volume2 color={colors.teal} size={19} />
                        )}
                      </Pressable>
                      <Pressable
                        accessibilityLabel={open ? 'Hide translation' : 'Show translation'}
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={() =>
                          setShownParagraphs((current) => toggle(current, paragraphIndex))
                        }
                      >
                        {open ? (
                          <EyeOff color={colors.muted} size={19} />
                        ) : (
                          <Eye color={colors.muted} size={19} />
                        )}
                      </Pressable>
                    </Row>
                  </View>
                  <Text style={[local.lineText, rtlStyle(text)]}>
                    {lineIndexes.map((lineIndex, position) => (
                      <Fragment key={lineIndex}>
                        {renderTokens(lineIndex)}
                        {position < lineIndexes.length - 1 ? ' ' : ''}
                      </Fragment>
                    ))}
                  </Text>
                  {selected && lineIndexes.includes(selected.line) ? glossBox() : null}
                  {open && translation ? (
                    <Text style={[local.translation, rtlStyle(translation)]}>{translation}</Text>
                  ) : null}
                </View>
              );
            })
          : null}

        {(textShown && !asParagraphs ? input.lines : []).map((line, lineIndex) => {
          const open = showAll || shownLines.includes(lineIndex);
          return (
            <View key={lineIndex} style={local.line}>
              <View style={local.lineHead}>
                {line.speaker ? <Text style={local.speaker}>{line.speaker}</Text> : <View />}
                <Row>
                  <Pressable
                    accessibilityLabel="Listen to this line"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => onPlay(line.text)}
                  >
                    {speakingText === line.text ? (
                      <ActivityIndicator color={colors.teal} size="small" />
                    ) : (
                      <Volume2 color={colors.teal} size={19} />
                    )}
                  </Pressable>
                  <Pressable
                    accessibilityLabel={open ? 'Hide translation' : 'Show translation'}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setShownLines((current) => toggle(current, lineIndex))}
                  >
                    {open ? (
                      <EyeOff color={colors.muted} size={19} />
                    ) : (
                      <Eye color={colors.muted} size={19} />
                    )}
                  </Pressable>
                </Row>
              </View>
              <Text style={[local.lineText, rtlStyle(line.text)]}>{renderTokens(lineIndex)}</Text>
              {selected?.line === lineIndex ? glossBox() : null}
              {open && line.translation ? (
                <Text style={[local.translation, rtlStyle(line.translation)]}>{line.translation}</Text>
              ) : null}
            </View>
          );
        })}
      </Card>
      <Button
        icon={ArrowRight}
        kind="primary"
        label={story ? 'Questions about the story' : "I've read it — questions"}
        onPress={onDone}
      />
    </View>
  );
}

// -------------------------------------------------------------------- focus

export function FocusView({
  focus,
  onPlay,
  onDone,
}: {
  focus: LessonContent['focus'];
  onPlay: (text: string) => void;
  onDone: () => void;
}) {
  const [shown, setShown] = useState<number[]>([]);
  return (
    <View style={local.stack}>
      <Card tone="teal">
        <Eyebrow>LANGUAGE FOCUS</Eyebrow>
        <Title>{focus.title}</Title>
        <Body style={rtlStyle(focus.explanation)}>{focus.explanation}</Body>
      </Card>
      {focus.examples.length ? (
        <Card>
          <Eyebrow>EXAMPLES</Eyebrow>
          {focus.examples.map((example, index) => {
            const open = shown.includes(index);
            return (
              <View key={index} style={local.example}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={[local.exampleText, rtlStyle(example.text)]}>{example.text}</Text>
                  <Row>
                    <Pressable
                      accessibilityLabel="Listen"
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => onPlay(example.text)}
                    >
                      <Volume2 color={colors.teal} size={19} />
                    </Pressable>
                    <Pressable
                      accessibilityLabel={open ? 'Hide translation' : 'Show translation'}
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() =>
                        setShown((current) =>
                          open ? current.filter((i) => i !== index) : [...current, index],
                        )
                      }
                    >
                      {open ? <EyeOff color={colors.muted} size={19} /> : <Eye color={colors.muted} size={19} />}
                    </Pressable>
                  </Row>
                </Row>
                {open ? (
                  <Text style={[local.translation, rtlStyle(example.translation)]}>{example.translation}</Text>
                ) : null}
              </View>
            );
          })}
        </Card>
      ) : null}
      <Button icon={ArrowRight} kind="primary" label="Got it — let's practise" onPress={onDone} />
    </View>
  );
}

// --------------------------------------------------------------------- task

const MAX_LEARNER_TURNS = 8;
const MIN_TURNS_TO_FINISH = 2;
/** The tutor may not close the role-play before this many learner turns. */
const MIN_TURNS_BEFORE_CLOSE = 3;

export function TaskView({
  lesson,
  progress,
  online,
  onPlay,
  onChat,
  onFeedback,
  onDone,
}: {
  lesson: Lesson;
  progress: LessonProgress;
  online: boolean;
  onPlay: (text: string) => void;
  onChat: (chat: ChatTurn[]) => void;
  onFeedback: (feedback: TaskFeedback) => void;
  onDone: () => void;
}) {
  // Rendered only for lessons that still have a conversation task.
  const task = lesson.content!.task!;
  const chat = progress.chat;
  // A submitted text survives an interruption, so it can be resubmitted.
  const [draft, setDraft] = useState(() =>
    task.kind === 'writing' ? chat.find((turn) => turn.role === 'learner')?.text ?? '' : '',
  );
  const [busy, setBusy] = useState<'' | 'turn' | 'feedback'>('');
  const [error, setError] = useState('');
  const [shownTranslations, setShownTranslations] = useState<number[]>([]);
  const learnerTurns = chat.filter((turn) => turn.role === 'learner').length;
  // Derived from the saved chat, so a closed conversation stays closed after
  // leaving and resuming the lesson.
  const ended =
    learnerTurns >= MAX_LEARNER_TURNS ||
    chat.some((turn) => turn.role === 'tutor' && turn.closing);

  // The role-play opens with the tutor's first line, once.
  useEffect(() => {
    if (task.kind === 'roleplay' && !chat.length && task.opener) {
      onChat([
        { role: 'tutor', text: task.opener, translation: task.openerTranslation, correction: '' },
      ]);
    }
  }, [task.kind, task.opener, task.openerTranslation, chat.length, onChat]);

  async function requestTurn(current: ChatTurn[]) {
    setBusy('turn');
    setError('');
    try {
      const { turn, done } = await nextTutorTurn(lesson, current);
      const turnsSoFar = current.filter((t) => t.role === 'learner').length;
      // A model that wraps up after one exchange is overruled: too short a
      // conversation practises almost nothing.
      const closing = done && turnsSoFar >= MIN_TURNS_BEFORE_CLOSE;
      onChat([...current, { ...turn, closing }]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The tutor could not reply.');
    } finally {
      setBusy('');
    }
  }

  async function send() {
    const message = draft.trim();
    if (!message || busy) return;
    const next = [...chat, { role: 'learner' as const, text: message, translation: '', correction: '' }];
    onChat(next);
    setDraft('');
    if (task.kind === 'roleplay') await requestTurn(next);
  }

  async function finish(current = chat) {
    setBusy('feedback');
    setError('');
    try {
      onFeedback(await getTaskFeedback(lesson, current));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Feedback could not be created.');
    } finally {
      setBusy('');
    }
  }

  async function submitWriting() {
    const text = draft.trim();
    if (!text || busy) return;
    const next = [{ role: 'learner' as const, text, translation: '', correction: '' }];
    onChat(next);
    await finish(next);
  }

  if (progress.taskFeedback) {
    return (
      <TaskFeedbackView
        criteria={task.successCriteria}
        feedback={progress.taskFeedback}
        onDone={onDone}
      />
    );
  }

  const lastLearnerTurn = chat[chat.length - 1]?.role === 'learner';
  const awaitingReply = task.kind === 'roleplay' && lastLearnerTurn && !busy;

  return (
    <View style={local.stack}>
      <Card tone="teal">
        <Eyebrow>{task.kind === 'roleplay' ? 'ROLE-PLAY' : 'WRITING TASK'}</Eyebrow>
        <Body style={rtlStyle(task.instructions)}>{task.instructions}</Body>
        {task.successCriteria.length ? (
          <View style={{ gap: 4 }}>
            {task.successCriteria.map((criterion) => (
              <Text key={criterion} style={[local.criterion, rtlStyle(criterion)]}>
                • {criterion}
              </Text>
            ))}
          </View>
        ) : null}
        <Body muted>Mistakes are fine here — focus on getting your message across.</Body>
      </Card>

      {!online ? (
        <Card>
          <Body>The real-life task needs the AI connection. You can skip it and still finish the lesson.</Body>
        </Card>
      ) : null}

      {task.kind === 'roleplay' ? (
        <View style={local.chat}>
          {chat.map((turn, index) => {
            const tutor = turn.role === 'tutor';
            const open = shownTranslations.includes(index);
            return (
              <View key={index} style={[local.bubbleRow, !tutor && { alignItems: 'flex-end' }]}>
                <View style={[local.bubble, tutor ? local.bubbleTutor : local.bubbleLearner]}>
                  <Text style={[local.bubbleText, !tutor && { color: '#FFFFFF' }, rtlStyle(turn.text)]}>
                    {turn.text}
                  </Text>
                  {tutor ? (
                    <Row style={{ marginTop: 6 }}>
                      <Pressable accessibilityLabel="Listen" accessibilityRole="button" hitSlop={8} onPress={() => onPlay(turn.text)}>
                        <Volume2 color={colors.teal} size={17} />
                      </Pressable>
                      {turn.translation ? (
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() =>
                            setShownTranslations((current) =>
                              open ? current.filter((i) => i !== index) : [...current, index],
                            )
                          }
                        >
                          <Text style={local.linkText}>{open ? 'Hide translation' : 'Translate'}</Text>
                        </Pressable>
                      ) : null}
                    </Row>
                  ) : null}
                  {tutor && open ? (
                    <Text style={[local.translation, rtlStyle(turn.translation)]}>{turn.translation}</Text>
                  ) : null}
                </View>
                {tutor && turn.correction ? (
                  <Text style={[local.correction, rtlStyle(turn.correction)]}>✎ {turn.correction}</Text>
                ) : null}
              </View>
            );
          })}
          {busy === 'turn' ? (
            <View style={local.typing}>
              <ActivityIndicator color={colors.teal} size="small" />
              <Text style={local.linkText}>Thinking…</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {error ? (
        <Card style={{ backgroundColor: colors.dangerSoft, borderWidth: 0 }}>
          <Body>{error}</Body>
          {awaitingReply ? (
            <Button compact label="Try again" onPress={() => void requestTurn(chat)} />
          ) : null}
        </Card>
      ) : null}

      {/* A reply can be pending after the app was closed mid-conversation. */}
      {awaitingReply && !error && online ? (
        <Button
          compact
          label="Get the tutor's reply"
          onPress={() => void requestTurn(chat)}
        />
      ) : null}

      {!ended && (task.kind === 'writing' || learnerTurns < MAX_LEARNER_TURNS) ? (
        <View style={local.composer}>
          <TargetTextInput
            accessibilityLabel={task.kind === 'roleplay' ? 'Your reply' : 'Your text'}
            editable={!busy && online}
            languageName={lesson.languageName}
            multiline
            onChangeText={setDraft}
            placeholder={
              task.kind === 'roleplay'
                ? `Reply in ${lesson.languageName}`
                : `Write in ${lesson.languageName}`
            }
            style={[
              local.composerInput,
              task.kind === 'writing' && { minHeight: 140 },
              rtlStyle(draft),
            ]}
            value={draft}
          />
          {task.kind === 'roleplay' ? (
            <Button
              disabled={!draft.trim() || !online || Boolean(busy) || awaitingReply}
              icon={Send}
              kind="primary"
              label="Send"
              onPress={() => void send()}
            />
          ) : (
            <Button
              disabled={!draft.trim() || !online}
              icon={Send}
              kind="primary"
              label="Submit for feedback"
              loading={busy === 'feedback'}
              onPress={() => void submitWriting()}
            />
          )}
        </View>
      ) : null}

      {task.kind === 'roleplay' && (ended || learnerTurns >= MIN_TURNS_TO_FINISH) ? (
        <Button
          disabled={Boolean(busy) && busy !== 'feedback'}
          icon={Flag}
          kind={ended ? 'primary' : 'secondary'}
          label={ended ? 'Get feedback on the conversation' : 'Finish the conversation'}
          loading={busy === 'feedback'}
          onPress={() => void finish()}
        />
      ) : null}
    </View>
  );
}

const OVERALL_TEXT: Record<TaskFeedback['overall'], string> = {
  achieved: 'Task achieved',
  partly: 'Partly achieved',
  not_yet: 'Not there yet',
};

function TaskFeedbackView({
  feedback,
  criteria,
  onDone,
}: {
  feedback: TaskFeedback;
  criteria: string[];
  onDone: () => void;
}) {
  return (
    <View style={local.stack}>
      <Card tone={feedback.overall === 'achieved' ? 'teal' : 'plain'}>
        <Eyebrow>TASK FEEDBACK</Eyebrow>
        <Title>{OVERALL_TEXT[feedback.overall]}</Title>
        {feedback.summary ? (
          <Body style={rtlStyle(feedback.summary)}>{feedback.summary}</Body>
        ) : null}
        {criteria.map((criterion, index) => (
          <Row key={criterion}>
            {feedback.criteriaMet[index] ? (
              <Check color={colors.teal} size={17} strokeWidth={3} />
            ) : (
              <X color={colors.muted} size={17} strokeWidth={3} />
            )}
            <Text style={[local.criterion, { flex: 1 }, rtlStyle(criterion)]}>{criterion}</Text>
          </Row>
        ))}
      </Card>
      {feedback.usedWell.length ? (
        <Card>
          <Eyebrow>YOU USED WELL</Eyebrow>
          {feedback.usedWell.map((item) => (
            <Text key={item} style={[local.criterion, rtlStyle(item)]}>✓ {item}</Text>
          ))}
        </Card>
      ) : null}
      {feedback.corrections.length ? (
        <Card>
          <Eyebrow>WORTH FIXING</Eyebrow>
          {feedback.corrections.map((correction, index) => (
            <CorrectionRow
              explanation={correction.explanation}
              key={index}
              original={correction.original}
              corrected={correction.corrected}
            />
          ))}
        </Card>
      ) : null}
      <Button icon={ArrowRight} kind="primary" label="See the lesson summary" onPress={onDone} />
    </View>
  );
}

function CorrectionRow({
  original,
  corrected,
  explanation,
}: {
  original: string;
  corrected: string;
  explanation: string;
}) {
  return (
    <View style={local.correctionRow}>
      {original ? (
        <Text style={[local.struck, rtlStyle(original)]}>{original}</Text>
      ) : null}
      <Text style={[local.corrected, rtlStyle(corrected)]}>{corrected}</Text>
      {explanation ? (
        <Text style={[local.glossNote, rtlStyle(explanation)]}>{explanation}</Text>
      ) : null}
    </View>
  );
}

// ------------------------------------------------------------------ summary

const DIFFICULTY: Array<{ value: LessonRating['difficulty']; label: string }> = [
  { value: 'too_easy', label: 'Too easy' },
  { value: 'just_right', label: 'Just right' },
  { value: 'too_hard', label: 'Too hard' },
];
const ENJOYMENT: Array<{ value: LessonRating['enjoyment']; label: string }> = [
  { value: 'low', label: 'Meh' },
  { value: 'ok', label: 'Fine' },
  { value: 'high', label: 'Enjoyed it' },
];

export function SummaryView({
  lesson,
  progress,
  onFinish,
}: {
  lesson: Lesson;
  progress: LessonProgress;
  onFinish: (rating: LessonRating, words: NewWord[]) => void;
}) {
  const score = scoreAttempts(progress.attempts);
  const recommendation = recommendNext(score);
  // One row per corrected form, so a first slip and a reveal of the same
  // item are not listed twice.
  const errors = Array.from(
    new Map(
      collectErrors(progress)
        .filter((error) => error.correction)
        .map((error) => [error.correction, error]),
    ).values(),
  );
  const newWords = lesson.content?.newWords ?? [];
  const [chosen, setChosen] = useState<number[]>(() => newWords.map((_, i) => i));
  const [rating, setRating] = useState<LessonRating>({ difficulty: '', enjoyment: '' });
  const minutes = Math.max(1, Math.round(progress.activeMs / 60_000));
  const usedWell = progress.taskFeedback?.usedWell ?? [];
  const goodAnswers = progress.attempts
    .filter((attempt) => attempt.accepted && attempt.tries <= 1 && attempt.hintsUsed === 0)
    .map((attempt) => attempt.targetWord)
    .filter(Boolean);
  const strengths = Array.from(new Set([...usedWell, ...goodAnswers])).slice(0, 6);

  return (
    <View style={local.stack}>
      <Card tone="night">
        <Eyebrow light>LESSON COMPLETE</Eyebrow>
        <Title light>{lesson.goal.canDo}</Title>
        <Body light style={rtlStyle(lesson.objective)}>{lesson.objective}</Body>
        <Row style={{ gap: 18, marginTop: 4 }}>
          <Metric label="On your own" value={score.total ? `${score.independent}/${score.total}` : '—'} />
          <Metric label="With help" value={`${score.accepted - score.independent}`} />
          <Metric label="Minutes" value={`${minutes}`} />
        </Row>
      </Card>

      {strengths.length ? (
        <Card>
          <Eyebrow>USED SUCCESSFULLY</Eyebrow>
          <Row wrap>
            {strengths.map((item) => (
              <Text key={item} style={local.pill}>{item}</Text>
            ))}
          </Row>
        </Card>
      ) : null}

      {errors.length ? (
        <Card>
          <Eyebrow>MAIN MISTAKES</Eyebrow>
          {errors.slice(0, 6).map((error, index) => (
            <CorrectionRow
              corrected={error.correction}
              explanation={error.grammarTopic}
              key={index}
              original={error.response}
            />
          ))}
        </Card>
      ) : null}

      <Card tone="teal">
        <Eyebrow>NEXT TIME</Eyebrow>
        <Body>{RECOMMENDATION_TEXT[recommendation]}</Body>
      </Card>

      {newWords.length ? (
        <Card>
          <Eyebrow>NEW WORDS FROM THIS LESSON</Eyebrow>
          <Body muted>Selected words are added to your active deck when you finish.</Body>
          {newWords.map((word, index) => {
            const on = chosen.includes(index);
            return (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                key={`${word.term}-${index}`}
                onPress={() =>
                  setChosen((current) =>
                    on ? current.filter((i) => i !== index) : [...current, index],
                  )
                }
                style={({ pressed }) => [local.wordRow, on && local.wordRowOn, pressed && kit.pressed]}
              >
                <View style={[local.checkbox, on && local.checkboxOn]}>
                  {on ? <Check color="#FFFFFF" size={14} strokeWidth={3} /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={local.wordTerm}>{word.term}</Text>
                  <Text style={[local.glossNote, rtlStyle(word.translation)]}>{word.translation}</Text>
                </View>
              </Pressable>
            );
          })}
        </Card>
      ) : null}

      <Card>
        <Eyebrow>HOW WAS IT?</Eyebrow>
        <Row wrap>
          {DIFFICULTY.map((option) => (
            <Chip
              active={rating.difficulty === option.value}
              key={option.value}
              label={option.label}
              onPress={() => setRating((current) => ({ ...current, difficulty: option.value }))}
            />
          ))}
        </Row>
        <Row wrap>
          {ENJOYMENT.map((option) => (
            <Chip
              active={rating.enjoyment === option.value}
              key={option.value}
              label={option.label}
              onPress={() => setRating((current) => ({ ...current, enjoyment: option.value }))}
            />
          ))}
        </Row>
      </Card>

      <Button
        icon={Check}
        kind="accent"
        label={chosen.length ? `Finish and add ${chosen.length} word${chosen.length === 1 ? '' : 's'}` : 'Finish lesson'}
        onPress={() => onFinish(rating, chosen.map((index) => newWords[index]))}
      />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View>
      <Text style={local.metricValue}>{value}</Text>
      <Text style={local.metricLabel}>{label}</Text>
    </View>
  );
}

const local = StyleSheet.create({
  stack: { gap: 14 },
  line: { gap: 6, paddingTop: 4 },
  lineHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  speaker: { color: colors.accent, fontSize: 13, fontWeight: '900' },
  lineText: { color: colors.ink, fontSize: 21, lineHeight: 31, fontWeight: '600' },
  tokenActive: { backgroundColor: colors.accentSoft, color: colors.teal },
  translation: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  gloss: {
    borderRadius: 8,
    backgroundColor: colors.tealPale,
    borderColor: '#C9DDD7',
    borderWidth: 1,
    padding: 10,
    gap: 2,
  },
  glossWord: { color: colors.teal, fontSize: 15, fontWeight: '900' },
  glossTranslation: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  glossNote: { color: colors.muted, fontSize: 14, lineHeight: 19 },
  example: { gap: 4, paddingVertical: 4 },
  exampleText: { flex: 1, color: colors.ink, fontSize: 18, fontWeight: '700', lineHeight: 25 },
  criterion: { color: colors.inkSoft, fontSize: 15, lineHeight: 21 },
  chat: { gap: 10 },
  bubbleRow: { gap: 4, alignItems: 'flex-start' },
  bubble: { maxWidth: '88%', borderRadius: 12, paddingHorizontal: 13, paddingVertical: 10 },
  bubbleTutor: { backgroundColor: colors.surface, borderColor: colors.line, borderWidth: 1 },
  bubbleLearner: { backgroundColor: colors.teal },
  bubbleText: { color: colors.ink, fontSize: 17, lineHeight: 24 },
  linkText: { color: colors.teal, fontSize: 13, fontWeight: '800' },
  correction: {
    maxWidth: '88%',
    color: colors.warning,
    fontSize: 14,
    lineHeight: 19,
    backgroundColor: colors.accentSoft,
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  typing: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  composer: { gap: 9 },
  composerInput: {
    minHeight: 64,
    borderColor: colors.lineStrong,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 17,
    paddingHorizontal: 13,
    paddingTop: 12,
    paddingBottom: 12,
    textAlignVertical: 'top',
  },
  correctionRow: { gap: 2, paddingVertical: 4 },
  struck: { color: colors.danger, fontSize: 15, textDecorationLine: 'line-through' },
  corrected: { color: colors.teal, fontSize: 16, fontWeight: '800' },
  pill: {
    borderRadius: 8,
    backgroundColor: colors.tealSoft,
    color: colors.teal,
    fontSize: 15,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  metricValue: { color: '#FFFFFF', fontSize: 22, fontWeight: '900' },
  metricLabel: { color: '#AFC0C8', fontSize: 12, fontWeight: '800' },
  wordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceAlt,
    padding: 11,
  },
  wordRowOn: { borderColor: colors.tealMid, backgroundColor: colors.tealPale },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { borderColor: colors.teal, backgroundColor: colors.teal },
  wordTerm: { color: colors.ink, fontSize: 17, fontWeight: '800' },
});
