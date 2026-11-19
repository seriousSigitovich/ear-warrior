// "You finished level 2" (spec 025, plan D1): opened once by the practice screen when a free learner reaches the end of
// the free levels. Never at entry; the paywall follows only if the learner asks for it.
import React, { useMemo } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Screen } from '../src/components/common/Screen';
import { LevelFinished } from '../src/components/paywall/LevelFinished';
import { usePro } from '../src/features/pro/usePro';
import { useHistory } from '../src/features/progress/useHistory';
import { useLibraryVersion } from '../src/features/tunes/useLibrary';
import { useRewards } from '../src/features/rewards/useRewards';
import { libraryCatalog } from '../src/services/melody/catalog';

export default function LevelFinishedScreen() {
  const router = useRouter();
  const { access } = usePro();
  const { attempts } = useHistory();
  const game = useRewards();
  const library = useLibraryVersion();
  const { played, total } = useMemo(() => {
    const free = libraryCatalog(attempts).filter((l) => l.rank <= access.freeMaxLevel);
    return {
      played: free.reduce((n, l) => n + l.played, 0),
      total: free.reduce((n, l) => n + l.tunes.length, 0),
    };
  }, [attempts, access.freeMaxLevel, library]);

  return (
    <Screen edges={['top', 'bottom']} style={{ paddingHorizontal: 0, paddingTop: 0 }}>
      <Stack.Screen options={{ headerShown: false }} />
      <LevelFinished
        level={access.freeMaxLevel}
        played={played}
        total={total}
        rankName={game?.rank.name ?? null}
        onSeePro={() =>
          router.replace({ pathname: '/paywall', params: { reason: 'level_finished' } })
        }
        onKeepPractising={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />
    </Screen>
  );
}
