import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import UserRound from 'lucide-react-native/icons/user-round';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  weakGrammar,
  type LearnerModel,
  type Mastery,
  type MasteryStatus,
} from '../learnerModel';
import type { CefrLevel, Skill } from '../types';
import { Body, Button, Card, colors, Eyebrow, Row, styles as kit } from './kit';

/**
 * A compact, honest view of the learner model on the Lesson tab. Areas without
 * enough evidence say so instead of showing a number. The full picture
 * (trends, word knowledge, can-do map) belongs to the Progress tab (Phase 3).
 */

const SKILL_LABELS: Array<[Skill, string]> = [
  ['vocabulary', 'Vocabulary'],
  ['grammar', 'Grammar'],
  ['reading', 'Reading'],
  ['writing', 'Writing'],
  ['fluency', 'Conversation'],
  ['listening', 'Listening'],
  ['speaking', 'Speaking'],
];

const STATUS_TEXT: Record<MasteryStatus, string> = {
  not_assessed: 'Not assessed yet',
  weak: 'Needs work',
  developing: 'Developing',
  solid: 'Solid',
  strong: 'Strong',
};

function statusColor(status: MasteryStatus) {
  if (status === 'strong' || status === 'solid') return colors.teal;
  if (status === 'weak') return colors.danger;
  if (status === 'developing') return colors.warning;
  return colors.faint;
}

function percent(mastery: Mastery) {
  return mastery.score === null ? '' : ` · ${Math.round(mastery.score * 100)}%`;
}

export default function LearnerProfile({
  model,
  level,
  levelUp,
  onLevelUp,
}: {
  model: LearnerModel;
  level: CefrLevel;
  levelUp: CefrLevel | null;
  onLevelUp: (level: CefrLevel) => void;
}) {
  const [open, setOpen] = useState(false);
  const weak = weakGrammar(model).slice(0, 3);
  const assessed = SKILL_LABELS.filter(([skill]) => model.skills[skill].score !== null).length;

  return (
    <Card>
      {levelUp ? (
        <View style={local.levelUp}>
          <Body>
            {`You have been strong across your last ${level} lessons. Ready to try ${levelUp}? Your level only changes if you choose to.`}
          </Body>
          <Button compact kind="primary" label={`Switch to ${levelUp}`} onPress={() => onLevelUp(levelUp)} />
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [local.header, pressed && kit.pressed]}
      >
        <UserRound color={colors.muted} size={18} />
        <View style={{ flex: 1 }}>
          <Eyebrow>WHAT THE TUTOR KNOWS ABOUT YOU</Eyebrow>
          <Text style={local.summary}>
            {model.lessonsCompleted
              ? `${model.lessonsCompleted} lesson${model.lessonsCompleted === 1 ? '' : 's'} · ${assessed} of ${SKILL_LABELS.length} skills assessed`
              : 'Nothing yet — it learns from your lessons'}
          </Text>
        </View>
        {open ? <ChevronUp color={colors.muted} size={18} /> : <ChevronDown color={colors.muted} size={18} />}
      </Pressable>

      {open ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 6 }}>
            {SKILL_LABELS.map(([skill, label]) => {
              const mastery = model.skills[skill];
              return (
                <Row key={skill} style={{ justifyContent: 'space-between' }}>
                  <Text style={local.label}>{label}</Text>
                  <Text style={[local.status, { color: statusColor(mastery.status) }]}>
                    {STATUS_TEXT[mastery.status]}
                    {percent(mastery)}
                  </Text>
                </Row>
              );
            })}
          </View>

          {weak.length ? (
            <View style={{ gap: 4 }}>
              <Text style={local.label}>Grammar to work on</Text>
              {weak.map((topic) => (
                <Text key={topic.id} style={local.topic}>
                  {`• ${topic.label}${percent(topic.mastery)}`}
                </Text>
              ))}
            </View>
          ) : null}

          <Body muted>
            Estimates come from your answers in lessons (on your own counts fully, with a hint or retry counts half) and need at least four answers before they appear. Listening and speaking are assessed once audio exercises arrive.
          </Body>
        </View>
      ) : null}
    </Card>
  );
}

const local = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  summary: { color: colors.inkSoft, fontSize: 14, fontWeight: '700', marginTop: 2 },
  label: { color: colors.inkSoft, fontSize: 14, fontWeight: '800' },
  status: { fontSize: 14, fontWeight: '800' },
  topic: { color: colors.inkSoft, fontSize: 14, lineHeight: 20 },
  levelUp: {
    gap: 10,
    borderRadius: 8,
    backgroundColor: colors.tealPale,
    borderColor: '#C9DDD7',
    borderWidth: 1,
    padding: 12,
  },
});
