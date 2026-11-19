// "You finished level 2" (spec 025 US2, plan D1): shown once, when the ladder would go past the free levels. It celebrates
// first — what the learner has done — and only then offers Pro; the way to keep practising for free is one tap too.
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '../common/Button';
import { Card } from '../common/Card';
import { Kicker } from '../common/Kicker';
import { colors, font, textAlpha } from '../../theme/nocturne';

export interface LevelFinishedProps {
  /** The last free level, which the learner has just finished. */
  level: number;
  /** Melodies of the free levels played at least once. */
  played: number;
  /** All melodies of the free levels. */
  total: number;
  /** The learner's rank title (Beginner … Mozart), when known. */
  rankName: string | null;
  onSeePro: () => void;
  onKeepPractising: () => void;
}

export function LevelFinished(p: LevelFinishedProps) {
  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
      <Kicker>{`Level ${p.level} finished`}</Kicker>
      <Text style={styles.title} accessibilityRole="header">
        You can play these by ear
      </Text>
      <Text style={styles.lead}>
        You passed the free levels. That is real ear training, and it stays yours.
      </Text>

      <Card style={styles.card}>
        <Row label="Melodies played" value={`${p.played} of ${p.total}`} />
        {p.rankName ? <Row label="Rank" value={p.rankName} /> : null}
      </Card>

      <Text style={styles.next}>
        Pro opens the next levels, with more melodies, harder jumps and your own level choice.
      </Text>

      <View style={styles.actions}>
        <Button label="See Pro" variant="filled" onPress={p.onSeePro} />
        <Button
          label={`Keep practising levels 1–${p.level}`}
          variant="secondary"
          onPress={p.onKeepPractising}
        />
      </View>
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 24, paddingTop: 48, paddingBottom: 32, gap: 16 },
  title: { color: colors.text, fontSize: 30, fontWeight: font.weightHeading, lineHeight: 36 },
  lead: { color: textAlpha[65], fontSize: 16, lineHeight: 24 },
  card: { gap: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  rowLabel: { color: textAlpha[65], fontSize: 14 },
  rowValue: { color: colors.text, fontSize: 16, fontWeight: font.weightHeading },
  next: { color: textAlpha[65], fontSize: 15, lineHeight: 22 },
  actions: { gap: 12, marginTop: 8 },
});
