// "Pro" in Settings (spec 025 FR-010): the status in one line, "Restore purchases", and "Manage subscription" (Google Play).
// Shown only when there is something to say; hidden in a build or on a server that does not enforce the paywall yet.
import React, { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Button } from '../common/Button';
import { Card } from '../common/Card';
import { Kicker } from '../common/Kicker';
import { usePro } from '../../features/pro/usePro';
import { getPurchaseFlow } from '../../services/billing/instance';
import { messageFor } from '../../services/billing/messages';
import { MANAGE_SUBSCRIPTION_URL, proStatus } from '../../services/billing/status';
import { colors, font, textAlpha } from '../../theme/nocturne';

export function ProSection() {
  const { info } = usePro();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const status = proStatus(info);
  if (!status) return null;

  const restore = async () => {
    const flow = getPurchaseFlow();
    if (!flow || busy) {
      setMessage('Google Play is not available right now. Try again later.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await flow.restore();
      setMessage(
        outcome.kind === 'done' ? 'Pro is back on this phone.' : messageFor(outcome, 'restore'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <Kicker>Pro</Kicker>
      <Card style={styles.card}>
        <Text style={styles.line} accessibilityRole="header">
          {status.line}
        </Text>
        {status.manage ? (
          <Button
            label="Manage subscription"
            variant="secondary"
            onPress={() => void Linking.openURL(MANAGE_SUBSCRIPTION_URL)}
          />
        ) : null}
        {status.restore ? (
          <Button
            label={busy ? 'Please wait…' : 'Restore purchases'}
            variant="ghost"
            disabled={busy}
            onPress={() => void restore()}
          />
        ) : null}
        {message ? (
          <Text style={styles.message} accessibilityRole="alert" accessibilityLiveRegion="polite">
            {message}
          </Text>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 28, gap: 8 },
  card: { gap: 12 },
  line: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: font.weightHeading },
  message: { color: textAlpha[65], fontSize: 13, lineHeight: 19 },
});
