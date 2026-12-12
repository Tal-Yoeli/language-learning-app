import * as Haptics from 'expo-haptics';
import Check from 'lucide-react-native/icons/check';
import Lightbulb from 'lucide-react-native/icons/lightbulb';
import RotateCcw from 'lucide-react-native/icons/rotate-ccw';
import Volume2 from 'lucide-react-native/icons/volume-2';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { evaluateAnswerOnline } from '../api';
import {
  answeredInWrongScript,
  arrangeOptions,
  itemNumber,
  dominantScript,
  looksLikeLanguage,
  revealsAnswer,
  scriptForLanguage,
  seededShuffle,
} from '../language';
import {
  choiceRetryAllowed,
  evaluateLocally,
  evaluateOffline,
  isAccepted,
} from '../evaluator';
import type {
  Attempt,
  Exercise,
  ExerciseType,
  Feedback,
  Lesson,
  Skill,
  StageId,
  Strand,
} from '../types';
import { clozeOptions } from '../validator';
import { Button, colors, rtlStyle, styles as kit } from './kit';
import TargetTextInput from './TargetTextInput';

/**
 * Runs one checkable item — a warm-up recall, a comprehension question or a
 * practice exercise — through: answer → (hint / retry) → answer revealed.
 * The answer is never revealed on the first mistake (brief §5, stage 4).
 */

export type RunnerItem = Omit<Exercise, 'type'> & {
  type: ExerciseType | 'warmup';
  cardId?: string;
};

type Phase = 'answer' | 'retry' | 'final';

const MAX_TRIES = 2;

export function skillFor(item: RunnerItem, stage: StageId): Skill {
  if (stage === 'warmup') return 'vocabulary';
  if (stage === 'input') return 'reading';
  if (item.type === 'translate') return 'writing';
  return item.grammarId ? 'grammar' : 'vocabulary';
}

export function strandFor(stage: StageId): Strand {
  if (stage === 'warmup' || stage === 'summary') return 'fluency';
  if (stage === 'input') return 'input';
  // The closing stage is now a story to listen to and read: input.
  if (stage === 'task') return 'input';
  return 'language';
}

const ACCEPTED_TITLES: Partial<Record<Feedback['verdict'], string>> = {
  correct: 'Correct',
  correct_alternative: 'Correct — a different valid wording',
  minor_spelling: 'Accepted — small spelling slip',
  unnatural: 'Understandable — a more natural way:',
};

export default function ExerciseRunner({
  item,
  stage,
  lesson,
  online,
  onDone,
  onPlay,
  promptLabel,
  skill,
}: {
  item: RunnerItem;
  stage: StageId;
  lesson: Lesson;
  online: boolean;
  onDone: (attempt: Attempt) => void;
  onPlay?: (text: string) => void;
  promptLabel?: string;
  /** Overrides the skill this item is evidence for (story questions). */
  skill?: Skill;
}) {
  const [response, setResponse] = useState('');
  const [tiles, setTiles] = useState<number[]>([]);
  const [phase, setPhase] = useState<Phase>('answer');
  const [tries, setTries] = useState(0);
  const [hintShown, setHintShown] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [wrongOptions, setWrongOptions] = useState<string[]>([]);
  const [overridden, setOverridden] = useState(false);
  const [firstTry, setFirstTry] = useState<{ response: string; feedback: Feedback } | null>(null);
  // "Answer in Greek": shown instead of spending a try on the wrong alphabet.
  const [languageNote, setLanguageNote] = useState('');
  const checkId = useRef(0);

  // A new item starts clean. Keyed on id so re-renders keep the state.
  useEffect(() => {
    checkId.current += 1;
    setResponse('');
    setTiles([]);
    setPhase('answer');
    setTries(0);
    setHintShown(false);
    setRevealed(false);
    setChecking(false);
    setFeedback(null);
    setWrongOptions([]);
    setOverridden(false);
    setFirstTry(null);
    setLanguageNote('');
  }, [item.id]);

  // Fill-in-the-blank is answered by choosing the word; conjugation stays
  // typed, since producing the form is the point there.
  // Error correction is a choice of corrected sentences when the lesson
  // provides them (lessons made earlier keep a typed answer).
  const isChoice =
    item.type === 'multiple_choice' ||
    item.type === 'cloze' ||
    (item.type === 'error_correction' && item.options.length >= 3);
  const isOrder = item.type === 'word_order';
  const answers = [item.answer, ...item.alternatives];

  // Generators tend to list the right option first. A shuffle seeded by the
  // item keeps the order stable across re-renders and resumes, and also fixes
  // lessons that were saved before this check existed.
  const options = useMemo(() => {
    if (!isChoice) return item.options;
    const base =
      item.type === 'cloze'
        ? clozeOptions(
            item,
            [
              ...lesson.targetWords.map((word) => word.term),
              ...(lesson.content?.input.glossary.map((entry) => entry.form) ?? []),
            ],
            (candidates) => seededShuffle(candidates, `${item.id}|distractors`),
          )
        : item.options;
    // Comprehension questions and practice items rotate separately, each from
    // its own lesson-specific starting slot.
    // Each kind of item (reading questions, practice, story questions) rotates
    // on its own: the id without its number.
    const series = item.id.replace(/-\d+$/, '');
    return arrangeOptions(base, item.answer, `${lesson.id}|${series}`, itemNumber(item.id));
  }, [isChoice, item, lesson.id, lesson.targetWords, lesson.content]);

  // Guidance must be in the mother tongue and must not contain the answer.
  // Checked again here because lessons saved earlier were not validated for it.
  const native = (text: string) =>
    looksLikeLanguage(text, lesson.motherTongue, lesson.languageName) ? text : '';
  const instruction = native(item.instruction);
  const explanation = native(item.explanation);
  const translation = native(item.translation);
  const hint = item.hint && !revealsAnswer(item.hint, answers) ? native(item.hint) : '';

  // Keyboard hint: the answer's language decides it, so a recall into Greek
  // asks for Greek and a translation back into Hebrew asks for Hebrew.
  const answerScript = dominantScript(item.answer);
  const answerInMotherTongue =
    answerScript !== null && answerScript === scriptForLanguage(lesson.motherTongue);
  const answerLanguage = answerInMotherTongue ? lesson.motherTongue : lesson.languageName;
  const accepted = Boolean(feedback && isAccepted(feedback.verdict)) || overridden;
  const builtSentence = tiles.map((index) => item.options[index]).join(' ');

  async function check(value: string) {
    const answer = value.trim();
    if (!answer || checking || phase === 'final') return;

    if (!isChoice && !isOrder && answeredInWrongScript(answer, item.answer)) {
      setLanguageNote(`Write your answer in ${answerLanguage}.`);
      return;
    }
    setLanguageNote('');

    const id = ++checkId.current;
    setChecking(true);
    // A chosen option is right or wrong exactly; no typo leniency applies.
    let result = evaluateLocally(isChoice ? { ...item, type: 'multiple_choice' } : item, answer);

    if (!result) {
      if (online && item.type !== 'warmup') {
        try {
          result = await evaluateAnswerOnline({
            lesson,
            exercise: { ...item, type: item.type },
            response: answer,
          });
        } catch {
          result = evaluateOffline(item, answer);
        }
      } else if (online && item.type === 'warmup') {
        // Warm-up is a quick recall of card translations: a reworded answer
        // is checked with the same evaluator, framed as a translation.
        try {
          result = await evaluateAnswerOnline({
            lesson,
            exercise: { ...item, type: 'translate' },
            response: answer,
          });
        } catch {
          result = evaluateOffline(item, answer);
        }
      } else {
        result = evaluateOffline(item, answer);
      }
    }

    if (id !== checkId.current) return;
    setChecking(false);

    const nextTries = tries + 1;
    setTries(nextTries);
    setFeedback(result);
    if (nextTries === 1 && !isAccepted(result.verdict)) {
      setFirstTry({ response: answer, feedback: result });
    }

    if (isAccepted(result.verdict)) {
      setPhase('final');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else if (nextTries >= MAX_TRIES || (isChoice && !choiceRetryAllowed(options.length))) {
      // With three options, removing the wrong one leaves a coin toss: a
      // second try would measure luck, not knowledge.
      setPhase('final');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } else {
      if (isChoice) setWrongOptions((current) => [...current, answer]);
      setPhase('retry');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  }

  function reveal() {
    checkId.current += 1;
    setChecking(false);
    setRevealed(true);
    setPhase('final');
    setFeedback(
      (current) =>
        current ?? {
          verdict: 'skipped',
          whatWasGood: '',
          whatToFix: '',
          why: '',
          betterVersion: '',
          errorType: 'none',
          grammarTopic: '',
          source: 'local',
        },
    );
  }

  function retry() {
    setPhase('answer');
    if (isOrder) setTiles([]);
  }

  function finish() {
    const final: Feedback = overridden
      ? { ...(feedback as Feedback), verdict: 'correct_alternative', source: 'learner_override' }
      : (feedback as Feedback);
    onDone({
      itemId: item.id,
      stage,
      exerciseType: item.type,
      skill: skill ?? skillFor(item, stage),
      strand: strandFor(stage),
      response: isOrder ? builtSentence : response.trim(),
      accepted: !revealed && (isAccepted(final.verdict) || overridden),
      feedback: final,
      tries: Math.max(1, tries),
      hintsUsed: hintShown ? 1 : 0,
      revealed,
      cardId: item.cardId ?? '',
      grammarId: item.grammarId,
      targetWord: item.targetWord,
      correctAnswer: item.answer,
      at: new Date().toISOString(),
      firstResponse: firstTry?.response ?? '',
      firstFeedback: firstTry?.feedback ?? null,
    });
  }

  const answering = phase !== 'final';

  return (
    <View style={local.wrap}>
      <View style={local.promptCard}>
        <Text style={local.instruction}>
          {promptLabel || instruction || 'Answer'}
        </Text>
        {item.prompt ? (
          <Text style={[local.prompt, rtlStyle(item.prompt)]}>{item.prompt}</Text>
        ) : null}
        {/* Without the intended meaning an error correction is guesswork
            ("Φέρε το" is fine for one person, wrong for two). */}
        {item.type === 'error_correction' && answering ? (
          <View style={local.context}>
            <Text style={local.contextLabel}>
              {translation ? 'One word is wrong. The sentence should mean:' : 'One word in this sentence is wrong.'}
            </Text>
            {translation ? (
              <Text style={[local.contextText, rtlStyle(translation)]}>{translation}</Text>
            ) : null}
          </View>
        ) : null}
        {/* The wrong sentence of an error correction is not read aloud
            before answering: hearing the mistake would teach it. */}
        {onPlay &&
        item.type !== 'translate' &&
        item.prompt &&
        stage !== 'warmup' &&
        !(item.type === 'error_correction' && answering) ? (
          <Pressable
            accessibilityLabel="Listen to the sentence"
            accessibilityRole="button"
            onPress={() => onPlay(item.prompt.replace(/_{2,}/g, '…'))}
            style={local.listen}
          >
            <Volume2 color={colors.nightText} size={18} />
            <Text style={local.listenText}>Listen</Text>
          </Pressable>
        ) : null}

        {isChoice ? (
          <View style={local.options}>
            {options.map((option) => {
              const wrong = wrongOptions.includes(option);
              const isAnswer = !answering && option === item.answer;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !answering || wrong }}
                  disabled={!answering || wrong || checking}
                  key={option}
                  onPress={() => {
                    setResponse(option);
                    void check(option);
                  }}
                  style={({ pressed }) => [
                    local.option,
                    wrong && local.optionWrong,
                    isAnswer && local.optionRight,
                    !answering && response === option && !isAnswer && local.optionWrong,
                    pressed && kit.pressed,
                  ]}
                >
                  <Text style={[local.optionText, rtlStyle(option)]}>{option}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : isOrder ? (
          <View style={local.orderWrap}>
            <View style={local.orderLine}>
              {tiles.length ? (
                tiles.map((tileIndex, position) => (
                  <Pressable
                    accessibilityLabel={`Remove ${item.options[tileIndex]}`}
                    accessibilityRole="button"
                    disabled={!answering}
                    key={`${tileIndex}-${position}`}
                    onPress={() =>
                      setTiles((current) => current.filter((_, i) => i !== position))
                    }
                    style={local.tilePlaced}
                  >
                    <Text style={local.tileText}>{item.options[tileIndex]}</Text>
                  </Pressable>
                ))
              ) : (
                <Text style={local.orderPlaceholder}>Tap the words in order</Text>
              )}
            </View>
            {answering ? (
              <View style={local.tileBank}>
                {item.options.map((token, index) =>
                  tiles.includes(index) ? null : (
                    <Pressable
                      accessibilityRole="button"
                      key={`${token}-${index}`}
                      onPress={() => setTiles((current) => [...current, index])}
                      style={({ pressed }) => [local.tile, pressed && kit.pressed]}
                    >
                      <Text style={local.tileText}>{token}</Text>
                    </Pressable>
                  ),
                )}
              </View>
            ) : null}
          </View>
        ) : (
          <TargetTextInput
            accessibilityLabel="Your answer"
            editable={answering && !checking}
            // The answer's language decides the keyboard: Greek keys for an
            // answer in Greek, the phone's own keyboard for Hebrew.
            languageName={answerLanguage}
            allowInApp={!answerInMotherTongue}
            multiline={item.type === 'translate' || item.type === 'error_correction'}
            onChangeText={(text) => {
              setResponse(text);
              if (languageNote) setLanguageNote('');
            }}
            onSubmit={() => void check(response)}
            placeholder="Type your answer"
            style={[local.input, rtlStyle(response)]}
            value={response}
          />
        )}
      </View>

      {languageNote ? (
        <View style={[local.feedback, { backgroundColor: colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Text style={local.feedbackTitle}>{languageNote}</Text>
        </View>
      ) : null}

      {hintShown && hint && phase !== 'final' ? (
        <View style={local.hint}>
          <Lightbulb color={colors.warning} size={17} />
          <Text style={[local.hintText, rtlStyle(hint)]}>{hint}</Text>
        </View>
      ) : null}

      {feedback && phase === 'retry' ? (
        <View style={[local.feedback, { backgroundColor: colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Text style={local.feedbackTitle}>Not quite — have another go</Text>
          <RetryPointer answers={answers} feedback={feedback} native={native} />
        </View>
      ) : null}

      {feedback && phase === 'final' ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            local.feedback,
            { backgroundColor: accepted ? colors.tealSoft : colors.dangerSoft },
          ]}
        >
          <Text style={local.feedbackTitle}>
            {overridden
              ? 'Counted as correct by you'
              : accepted
                ? ACCEPTED_TITLES[feedback.verdict] ?? 'Correct'
                : revealed && feedback.verdict === 'skipped'
                  ? 'Answer'
                  : 'The answer'}
          </Text>
          {!accepted || feedback.verdict === 'minor_spelling' || feedback.verdict === 'unnatural' ? (
            <Text style={[local.answer, rtlStyle(item.answer)]}>
              {feedback.betterVersion && accepted ? feedback.betterVersion : item.answer}
            </Text>
          ) : null}
          <FeedbackLines feedback={feedback} native={native} showBetter={!accepted} />
          {!accepted && response.trim() && !isChoice && !isOrder ? (
            <Text style={local.muted}>Your answer: {response.trim()}</Text>
          ) : null}
          {explanation ? (
            <Text style={[local.explanation, rtlStyle(explanation)]}>{explanation}</Text>
          ) : null}
          {translation ? (
            <Text style={[local.muted, rtlStyle(translation)]}>{translation}</Text>
          ) : null}
        </View>
      ) : null}

      <View style={local.actions}>
        {phase === 'final' ? (
          <>
            <Button icon={Check} kind="primary" label="Continue" onPress={finish} />
            {!accepted && !revealed && !isChoice && !isOrder && response.trim() ? (
              <Button
                compact
                kind="quiet"
                label="My answer was right — count it"
                onPress={() => setOverridden(true)}
              />
            ) : null}
          </>
        ) : phase === 'retry' ? (
          <>
            {!isChoice ? (
              <Button
                icon={RotateCcw}
                kind="primary"
                label={isOrder ? 'Try again' : 'Check again'}
                loading={checking}
                onPress={() => (isOrder ? retry() : void check(response))}
              />
            ) : null}
            {hint && !hintShown ? (
              <Button
                compact
                icon={Lightbulb}
                label="Show a hint"
                onPress={() => setHintShown(true)}
              />
            ) : null}
            <Button compact kind="quiet" label="Show the answer" onPress={reveal} />
          </>
        ) : (
          <>
            {!isChoice ? (
              <Button
                disabled={isOrder ? tiles.length !== item.options.length : !response.trim()}
                icon={Check}
                kind="primary"
                label="Check"
                loading={checking}
                onPress={() => void check(isOrder ? builtSentence : response)}
              />
            ) : null}
            <Button compact kind="quiet" label="I don't know" onPress={reveal} />
          </>
        )}
      </View>
    </View>
  );
}

const NUDGES: Record<Feedback['errorType'], string> = {
  none: 'Read the question again and compare carefully.',
  spelling: 'Check the spelling letter by letter.',
  accent: 'Check the accent marks.',
  grammar: 'The words are close: look again at the grammar (endings, articles, agreement).',
  vocabulary: 'One of the words does not fit here: check the meaning.',
  word_order: 'The words are right; check their order.',
  meaning: 'The meaning changed: compare it with the prompt.',
  other: 'Not quite: read the instruction and try once more.',
};

/**
 * What a learner sees after a first mistake: where to look, never the fix.
 * The full correction waits until the answer is revealed, so the second try
 * is still a real recall rather than copying.
 */
function RetryPointer({
  feedback,
  answers,
  native,
}: {
  feedback: Feedback;
  answers: string[];
  native: (text: string) => string;
}) {
  const safe = (text: string | undefined) =>
    text && !revealsAnswer(text, answers) ? native(text) : '';
  const good = safe(feedback.whatWasGood);
  const pointer = safe(feedback.nudge) || NUDGES[feedback.errorType] || NUDGES.other;
  return (
    <>
      {good ? <Text style={[local.feedbackText, rtlStyle(good)]}>✓ {good}</Text> : null}
      <Text style={[local.feedbackText, rtlStyle(pointer)]}>{pointer}</Text>
    </>
  );
}

function FeedbackLines({
  feedback,
  showBetter,
  native,
}: {
  feedback: Feedback;
  showBetter: boolean;
  native: (text: string) => string;
}) {
  const lines = [
    native(feedback.whatWasGood) && `✓ ${feedback.whatWasGood}`,
    native(feedback.whatToFix),
    native(feedback.why),
    showBetter && feedback.betterVersion ? `→ ${feedback.betterVersion}` : '',
  ].filter(Boolean) as string[];

  return (
    <>
      {lines.map((line) => (
        <Text key={line} style={[local.feedbackText, rtlStyle(line)]}>
          {line}
        </Text>
      ))}
    </>
  );
}

const local = StyleSheet.create({
  wrap: { gap: 12 },
  promptCard: {
    borderRadius: 8,
    backgroundColor: colors.night,
    padding: 20,
    gap: 14,
  },
  instruction: { color: colors.nightText, fontSize: 14, fontWeight: '900' },
  prompt: { color: '#FFFFFF', fontSize: 26, fontWeight: '900', lineHeight: 34 },
  listen: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  listenText: { color: colors.nightText, fontSize: 14, fontWeight: '800' },
  context: {
    borderLeftColor: colors.nightText,
    borderLeftWidth: 3,
    gap: 4,
    paddingLeft: 10,
    paddingVertical: 2,
  },
  contextLabel: { color: colors.nightText, fontSize: 13, fontWeight: '800' },
  contextText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', lineHeight: 24 },
  options: { gap: 9 },
  option: {
    minHeight: 50,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  optionWrong: { backgroundColor: colors.dangerSoft, opacity: 0.75 },
  optionRight: { backgroundColor: colors.tealSoft },
  optionText: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  input: {
    minHeight: 54,
    borderColor: '#61707A',
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: '#FFFFFF',
    color: colors.ink,
    fontSize: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  orderWrap: { gap: 12 },
  orderLine: {
    minHeight: 54,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#61707A',
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    padding: 9,
  },
  orderPlaceholder: { color: colors.faint, fontSize: 15 },
  tileBank: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tilePlaced: {
    borderRadius: 8,
    backgroundColor: colors.tealSoft,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  tileText: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  hint: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    borderRadius: 8,
    backgroundColor: colors.accentSoft,
    padding: 12,
  },
  hintText: { flex: 1, color: colors.ink, fontSize: 15, lineHeight: 21 },
  feedback: { borderRadius: 8, padding: 14, gap: 5 },
  feedbackTitle: { color: colors.ink, fontSize: 13, fontWeight: '900' },
  answer: { color: colors.ink, fontSize: 19, fontWeight: '900' },
  feedbackText: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  explanation: { color: colors.inkSoft, fontSize: 14, lineHeight: 20, marginTop: 4 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  actions: { gap: 9 },
});
