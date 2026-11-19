// Practice screen (T034): wires the practice loop to transport controls and feedback (US1).
// Redesigned onto Nocturne: a Practice/Level header, a per-phase stage, and feedback rendered
// as a verdict card + note chips (with a non-blocking tuning advisory) or a calm retry state.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  InteractionManager,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Session } from '../src/models';
import { curatedMelody, historyFromAttempts, tuneIdOf } from '../src/services/melody/curated';
import { catalogTune } from '../src/services/melody/catalog';
import { usePro } from '../src/features/pro/usePro';
import { showLevelFinishedOnce } from '../src/features/pro/paywallNav';
import { canPlayLevel } from '../src/features/difficulty/access';
import { MAX_RANK, MIN_RANK, getLevel, getLevelByRank } from '../src/services/melody/levels';
import { scoreOf } from '../src/lib/review';
import { getRewards } from '../src/services/rewards/instance';
import { useRewards } from '../src/features/rewards/useRewards';
import { serverGrader } from '../src/features/practice/grader';
import { getAudioCache, prefetchLevel } from '../src/services/tunes/instance';
import { libraryTune } from '../src/services/tunes/library';
import { getMelodyProgress } from '../src/services/progress/instance';
import { requestSync } from '../src/services/sync/instance';
import { MelodyPlaceRow, skipTarget, usablePlace } from '../src/lib/melodyProgress';
import { phraseCount } from '../src/lib/phrases';
import { completionEvent, GameEvent, phraseEvents } from '../src/services/rewards/events';
import { gameSummary, MelodyEarnings } from '../src/services/rewards/summary';
import type { PhraseResult } from '../src/services/rewards/types';
import { RankUpModal } from '../src/components/gamification/RankUpModal';
import { SettingsButton, SettingsPanel } from '../src/components/practice/SettingsPanel';
import { FretPosition, fretMidi, tapStatuses } from '../src/lib/fretboard';
import {
  DraftState,
  draftPhraseChecked,
  draftPhraseStarted,
  initialDraft,
  toggleDraft,
} from '../src/lib/draft';
import { shouldOfferHelp } from '../src/lib/hints';
import { createAudioPlayback } from '../src/services/audio/playback';
import { createAudioSession } from '../src/services/audio/session';
import { KEY_VALUE_TABLE, defaultRowStore } from '../src/services/storage/db';
import {
  createAttemptRepository,
  createMelodyRepository,
  createSessionRepository,
} from '../src/services/storage/repositories';
import {
  createAttemptLogOutbox,
  createNullAttemptLogClient,
  defaultAttemptLogClient,
} from '../src/services/logging/attemptLog';
import { createProgressClient } from '../src/services/progress/client';
import { createProgressOutbox } from '../src/services/progress/outbox';
import { getDifficultyRepository } from '../src/features/difficulty/difficultyRepository';
import { getAuthService } from '../src/features/auth/authService';
import { getOrCreateDeviceId, keyValueOverRowStore } from '../src/lib/deviceId';
import { setPhase, track } from '../src/features/analytics/tracker';
import { PracticeLoopDeps, usePracticeLoop } from '../src/features/practice/usePracticeLoop';
import { persistGradedAttempt } from '../src/features/practice/persist';
import { useSession } from '../src/features/practice/session';
import { Screen } from '../src/components/common/Screen';
import { Kicker } from '../src/components/common/Kicker';
import { Tag } from '../src/components/common/Tag';
import { TransportControls } from '../src/components/controls/TransportControls';
import { SpeedSlider } from '../src/components/controls/SpeedSlider';
import { DEFAULT_SPEED, SPEED_KEY, parseSpeed } from '../src/lib/speed';
import { PracticeStage } from '../src/components/practice/PracticeStage';
import { clearOpened, saveOpened } from '../src/lib/lastOpened';
import { PhraseProgress } from '../src/components/practice/PhraseProgress';
import { TuneComplete } from '../src/components/feedback/TuneComplete';
import { StatusNotice, noticeFor } from '../src/components/practice/StatusNotice';
import { FretboardAnswer } from '../src/components/practice/FretboardAnswer';
import { Fretboard } from '../src/components/fretboard/Fretboard';
import { VerdictBanner } from '../src/components/feedback/VerdictBanner';
import { NoteResultChips } from '../src/components/feedback/NoteResultChips';
import { RankChangeBanner } from '../src/components/feedback/RankChangeBanner';
import { StuckHelp } from '../src/components/feedback/StuckHelp';
import { colors, withAlpha } from '../src/theme/nocturne';

const APP_VERSION = '0.1.0';
/** A melody counts as finished from this share of its notes landed (the server's pass mark for a phrase). */
const COMPLETION_PASS = 80;
/** Room the navigation bar keeps on each side of the title for the back arrow and the settings icon, dp. */
const TITLE_SIDE = 68;

/** Every pitch the fretboard can sound (E2–E5), rendered ahead of time so a tap plays at once. */
const FRETBOARD_MIDI = Array.from({ length: 37 }, (_, i) => 40 + i);

/** Fret height on the result view, where the board sits in a scrolling column. */
const RESULT_FRET_HEIGHT = 26;

// Backend base URL (Node/Postgres). Absent in a build without it → telemetry and progress are no-ops
// and the app stays fully offline.
const API_URL = process.env.EXPO_PUBLIC_API_URL;

export default function Practice() {
  // A tune picked from the library (`/practice?tune=<id>`): it is served first, whatever the level in
  // effect; after it practice carries on as usual. An unknown id is ignored.
  const { tune: tuneParam, resume: resumeParam } = useLocalSearchParams<{
    tune?: string;
    resume?: string;
  }>();
  // Spec 025: a free learner's ladder stops at the free level, and a tune above it is not served (the server would refuse it).
  const router = useRouter();
  const { access } = usePro();
  const accessRef = useRef(access);
  accessRef.current = access;
  const picked = useMemo(() => {
    const tune = tuneParam ? catalogTune(tuneParam) : null;
    return tune && !tune.locked && canPlayLevel(tune.rank, accessRef.current) ? tune : null;
  }, [tuneParam]);
  const pickedPending = useRef(picked !== null);
  // Melody ids served as picks: recorded like any tune, but they do not move the difficulty rank.
  const pickedMelodies = useRef(new Set<string>());
  // Where an earlier visit stopped in the picked tune (spec 017): read before practice starts (undefined while
  // loading, null when there is none). The row's Continue opens at that phrase (`resume=1`); tapping the row
  // opens at phrase 1 with "Skip to phrase N". The place applies to the picked melody only.
  const melodyProgress = useMemo(() => getMelodyProgress(), []);
  const [bookmark, setBookmark] = useState<MelodyPlaceRow | null | undefined>(undefined);
  const resumeServed = useRef<string | null>(null);
  useEffect(() => {
    if (!picked) {
      setBookmark(null);
      return;
    }
    melodyProgress.repo
      .get(picked.id)
      .then(setBookmark)
      .catch(() => setBookmark(null));
  }, [picked, melodyProgress]);
  // Rewards (spec 013, 024): the server grades every phrase and pays by its own rules. This screen sends the notes tapped,
  // shows what comes back and sends the events that came with it; it computes none of it.
  const rewards = useMemo(() => getRewards(), []);
  const grader = useMemo(() => serverGrader(rewards), [rewards]);
  const standing = useRewards();
  // XP each phrase paid during this visit, keyed `<melody id>:<phrase>`, for the result card.
  const [phraseXp, setPhraseXp] = useState<Record<string, number>>({});
  // What each melody of this visit earned in all, from the server's answers, for the closing card.
  const [earnings, setEarnings] = useState<Record<string, MelodyEarnings>>({});
  // The melody finished last (its closing card shows what it earned).
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const [rankUpName, setRankUpName] = useState<{ id: string; name: string } | null>(null);
  // Helps (first note, show answer) taken during the melody on screen: mastery counts melodies without any.
  const melodyHelps = useRef(0);
  const emit = useCallback((events: GameEvent[]) => {
    for (const e of events) track(e.name, e.props);
  }, []);
  // Which help, if any, the learner took on the phrase on screen: rides along on its next check.
  const helpRef = useRef<string>('none');
  // Draft mode (spec 008): on/off for this visit, and whether it was used on the phrase on screen. The
  // ref is what the loop's callbacks read; the state is what renders.
  const [draft, setDraftState] = useState<DraftState>(initialDraft);
  const draftRef = useRef(draft);
  const setDraft = useCallback((next: DraftState) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  // The last draft tap, flashed on the board.
  const [flash, setFlash] = useState<{ position: FretPosition; id: number; midi: number } | null>(
    null,
  );
  // One durable store shared by every repository, and one session per visit to this screen.
  const store = useMemo(() => defaultRowStore(), []);
  const repos = useMemo(
    () => ({
      sessions: createSessionRepository(store),
      attempts: createAttemptRepository(store),
      melodies: createMelodyRepository(store),
    }),
    [store],
  );
  const sessionId = useMemo(() => `s_${Date.now()}`, []);
  const outbox = useMemo(
    () => createAttemptLogOutbox(defaultAttemptLogClient(API_URL) ?? createNullAttemptLogClient()),
    [],
  );
  // The signed-in learner's progress lives on the backend; null in a build without one. Practice itself
  // never needs it: anonymous learners and a dead network just use the local record.
  const progress = useMemo(() => {
    const client = createProgressClient(API_URL);
    if (!client) return null;
    const getToken = () => getAuthService().getToken();
    const outbox = createProgressOutbox({
      client,
      getToken,
      kv: keyValueOverRowStore(store, KEY_VALUE_TABLE),
      getAttempt: (id) => repos.attempts.get(id),
    });
    return { client, getToken, outbox };
  }, [store, repos.attempts]);
  const difficulty = getDifficultyRepository();
  const [deviceId, setDeviceId] = useState<string | null>(null);

  // Playback speed: remembered between visits, read by the loop at each play through a ref (so moving
  // the slider never rebuilds the loop), applied at once to a melody already sounding, and sent with
  // the play/check events.
  const kv = useMemo(() => keyValueOverRowStore(store, KEY_VALUE_TABLE), [store]);
  const [speed, setSpeed] = useState(DEFAULT_SPEED);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  useEffect(() => {
    void kv
      .getItem(SPEED_KEY)
      .then((stored) => setSpeed(parseSpeed(stored)))
      .catch(() => undefined);
  }, [kv]);

  // Create the Session row up front so attempts always have a parent (FR-018).
  useEffect(() => {
    const session: Session = {
      id: sessionId,
      startedAt: new Date().toISOString(),
      endedAt: null,
      difficultyMode: 'adaptive',
      currentDifficultyId: '',
      attemptCount: 0,
      accuracyPct: 0,
    };
    void repos.sessions.create(session);
    void getOrCreateDeviceId(keyValueOverRowStore(store, KEY_VALUE_TABLE)).then(setDeviceId);
  }, [repos.sessions, sessionId, store]);

  // Send what an earlier visit could not (offline, app killed before the post finished).
  useEffect(() => {
    void progress?.outbox.flush();
  }, [progress]);

  /** What the next melody is picked against: the account's history when signed in, else this device's. */
  const loadHistory = useCallback(async () => {
    const token = progress ? await progress.getToken() : null;
    const remote = progress && token ? await progress.client.history(token) : null;
    return remote ?? historyFromAttempts(await repos.attempts.all());
  }, [progress, repos.attempts]);

  const session = useSession(sessionId, repos.sessions);
  // `end` is stable enough to run on unmount; ending is idempotent (`ended` is terminal).
  const endSession = session.end;
  useEffect(() => () => endSession(), [endSession]);

  // Beta analytics: one start/end pair per visit to this screen. The end reads the tally through a ref
  // because the cleanup closes over the first render's state.
  const attemptCountRef = useRef(0);
  attemptCountRef.current = session.state.attemptCount;
  useEffect(() => {
    const startedAt = Date.now();
    track('session_start');
    return () =>
      track('session_end', {
        attempt_count: attemptCountRef.current,
        duration_s: Math.round((Date.now() - startedAt) / 1000),
      });
  }, []);

  const playback = useMemo(() => createAudioPlayback(), []);
  // The level in effect, for events sent from inside the loop's callbacks.
  const rankRef = useRef(1);

  const changeSpeed = useCallback(
    (next: number) => {
      setSpeed(next);
      playback.setRate(next); // the melody sounding now, if any, follows the slider
      void kv.setItem(SPEED_KEY, String(next)).catch(() => undefined);
    },
    [kv, playback],
  );

  // Tap-to-hear must not stutter: materialize the tones once the screen has settled.
  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      void playback.preload(FRETBOARD_MIDI).catch(() => undefined);
    });
    return () => task.cancel();
  }, [playback]);

  // What the server paid for a phrase, wherever it comes from: the answer to the check itself, or — for a tune the app
  // graded on the device — the payout that follows. Shows the XP, tallies the melody's earnings, sends the events.
  const applyReward = useCallback(
    (playId: string, phrase: number, levelId: string, reward: PhraseResult) => {
      const xp = reward.payout.xp;
      if (xp > 0) setPhraseXp((prev) => ({ ...prev, [`${playId}:${phrase}`]: xp }));
      setEarnings((prev) => {
        const was = prev[playId] ?? { phrases: 0, challenges: 0, allBonus: 0 };
        return {
          ...prev,
          [playId]: {
            phrases: was.phrases + xp,
            challenges:
              was.challenges + reward.challengesPaid.reduce((sum, c) => sum + c.rewardXp, 0),
            allBonus: was.allBonus + reward.allBonusXp,
          },
        };
      });
      emit(phraseEvents(reward, levelId));
      if (reward.rankUp) setRankUpName(reward.rankUp);
    },
    [emit],
  );
  useEffect(
    () =>
      grader.onReward?.(({ melodyId: playId, level: levelId, phraseIndex, reward }) =>
        applyReward(playId, phraseIndex, levelId, reward),
      ),
    [grader, applyReward],
  );

  const deps = useMemo<PracticeLoopDeps>(
    () => ({
      nextMelody: (level, seed, mastered, recent) => {
        if (picked && pickedPending.current) {
          pickedPending.current = false;
          const m = curatedMelody(getLevelByRank(picked.rank), seed, picked.id);
          pickedMelodies.current.add(m.id);
          resumeServed.current = m.id;
          return m;
        }
        return curatedMelody(level, seed, undefined, mastered, recent);
      },
      adapts: (m) => !pickedMelodies.current.has(m.id),
      access: () => accessRef.current,
      // Plan D1: a free learner who finishes the free levels sees the "level finished" screen once.
      onLadderBlocked: () => void showLevelFinishedOnce(() => router.push('/level-finished')),
      resumeOf: (m) =>
        bookmark && m.id === resumeServed.current && usablePlace(bookmark, phraseCount(m))
          ? { saves: bookmark.grades, startPhrase: resumeParam === '1' ? bookmark.phrase : 0 }
          : null,
      // Each first try saves the place; the server gets it when it can (spec 017).
      onProgress: (m, saves) => {
        void melodyProgress.repo
          .save(tuneIdOf(m.id), phraseCount(m), saves)
          .then(() => melodyProgress.sync?.flush())
          .catch(() => undefined);
      },
      loadHistory,
      playback,
      session: createAudioSession(),
      grader,
      // A tune's clip comes from the server and is kept on the device: make sure it is there before it plays.
      ensureAudio: async (m) => {
        const tune = libraryTune(tuneIdOf(m.id));
        return tune ? getAudioCache().ensure(tune) : true;
      },
      seed: () => Math.floor(Math.random() * 1e9),
      difficulty,
      speed: () => speedRef.current,
      sessionId,
      onAttemptGraded: (attempt, melody, level) => {
        // Every attempt is recorded (FR-012), moves the session tally, and goes up to the backend
        // on its own: the outbox keeps it until the server has it.
        void persistGradedAttempt(attempt, melody, level, {
          attempts: repos.attempts,
          melodies: repos.melodies,
          outbox,
          appVersion: APP_VERSION,
          deviceId: deviceId ?? 'dev_pending',
        })
          .then(() => progress?.outbox.enqueue(attempt))
          .catch(() => undefined);
        session.recordAttempt(attempt.verdict === 'correct');
        // Finished: there is no place to continue at any more.
        void clearOpened(kv, tuneIdOf(melody.id)).catch(() => undefined);
        void melodyProgress.repo
          .clear(tuneIdOf(melody.id))
          .then(() => melodyProgress.sync?.flush())
          .catch(() => undefined);
        // The melody is done: it counts as an exercise when enough of it was landed. What it earned has already
        // come back with its phrases' checks; this only names the event and opens the closing card.
        const accuracy = scoreOf(attempt.noteResults).pct;
        if (accuracy >= COMPLETION_PASS) {
          emit([
            completionEvent(
              tuneIdOf(melody.id),
              melody.difficultyId,
              accuracy,
              melodyHelps.current,
            ),
          ]);
        }
        setFinishedId(melody.id);
        void requestSync({ force: true }); // the place left behind goes up to the account at once
      },
      // One check per phrase. `n` is the tune of this visit it belongs to, `first` marks the try the
      // tune is scored on.
      onPhraseChecked: ({
        phrase,
        phrases,
        grade,
        first,
        melodyId: playId,
        level: levelId,
        reward,
      }) => {
        const checked = draftPhraseChecked(draftRef.current);
        setDraft(checked.state);
        track('answer_check', {
          verdict: grade.verdict,
          rank: rankRef.current,
          n: attemptCountRef.current + 1,
          speed: speedRef.current,
          phrase: phrase + 1,
          phrases,
          first,
          help: helpRef.current,
          draft: checked.draft,
        });
        // What the server paid for the phrase (nothing for one below the pass mark or already paid). A phrase the
        // app graded itself has no reward yet: it arrives later (`grader.onReward`).
        if (reward) applyReward(playId, phrase, levelId, reward);
      },
    }),
    [
      playback,
      repos,
      difficulty,
      loadHistory,
      progress,
      sessionId,
      outbox,
      deviceId,
      session,
      setDraft,
      picked,
      grader,
      emit,
      applyReward,
      bookmark,
      resumeParam,
      melodyProgress,
      kv,
      router,
    ],
  );

  const loop = usePracticeLoop(deps);
  rankRef.current = loop.level.rank;

  const phraseKey = `${loop.melody?.id}:${loop.phraseIndex}`;
  useEffect(() => {
    helpRef.current = 'none';
    setDraft(draftPhraseStarted(draftRef.current));
  }, [phraseKey, setDraft]);
  const loopRetryWithHint = loop.retryWithHint;
  const loopRevealAnswer = loop.revealAnswer;
  const showFirstNote = useCallback(() => {
    helpRef.current = 'first_note';
    melodyHelps.current += 1;
    loopRetryWithHint();
  }, [loopRetryWithHint]);
  const showAnswer = useCallback(() => {
    helpRef.current = 'answer';
    melodyHelps.current += 1;
    loopRevealAnswer();
  }, [loopRevealAnswer]);
  const currentMelodyId = loop.melody?.id;
  useEffect(() => {
    melodyHelps.current = 0; // a new melody starts without helps taken
  }, [currentMelodyId]);

  // Funnel analytics inside the loop: heard a melody → started tapping → checked (`answer_check` above).
  // The phase rides along on `app_background`, so a leave mid-answer shows as such.
  useEffect(() => setPhase(loop.phase), [loop.phase]);
  const rank = loop.level.rank;
  const melodyId = loop.melody?.id;
  // The clips of the level in use and the next one are fetched ahead, so a melody starts without a wait.
  useEffect(() => prefetchLevel(rank), [rank]);
  // Home's Continue offers the melody last opened, even when nothing was answered in it.
  useEffect(() => {
    if (melodyId) void saveOpened(kv, tuneIdOf(melodyId)).catch(() => undefined);
  }, [kv, melodyId]);
  // Keyed on the melody alone: once per melody, not again when the level changes under it.
  useEffect(() => {
    if (melodyId) track('melody_play', { rank, speed: speedRef.current });
  }, [melodyId]);
  const tappedMelody = useRef<string | null>(null);
  const tapped = loop.phase === 'awaitingInput' && loop.answer.length > 0;
  useEffect(() => {
    if (!tapped || !melodyId || tappedMelody.current === melodyId) return;
    tappedMelody.current = melodyId; // once per melody, however often the answer is cleared
    track('answer_start', { rank });
  }, [tapped, melodyId, rank]);
  // How often a melody is heard again before Check (`where` tells answering from the result view).
  const replays = useRef({ melodyId: '', n: 0 });
  const loopReplay = loop.replay;
  const replay = useCallback(() => {
    if (!melodyId) return;
    if (replays.current.melodyId !== melodyId) replays.current = { melodyId, n: 0 };
    replays.current.n += 1;
    track('melody_replay', {
      rank,
      n: replays.current.n,
      where: loop.phase,
      speed: speedRef.current,
    });
    void loopReplay();
  }, [melodyId, rank, loop.phase, loopReplay]);

  // Hearing the whole melody on request counts as a replay too (`where` tells them apart).
  const loopHearWhole = loop.hearWhole;
  const hearWhole = useCallback(() => {
    if (!melodyId) return;
    if (replays.current.melodyId !== melodyId) replays.current = { melodyId, n: 0 };
    replays.current.n += 1;
    track('melody_replay', {
      rank,
      n: replays.current.n,
      where: 'whole',
      speed: speedRef.current,
    });
    void loopHearWhole();
  }, [melodyId, rank, loopHearWhole]);

  // Practice starts playing by itself (spec 014): once the learner's level is loaded, serve a melody. If
  // that fails, the idle screen keeps its Play melody button so nobody is stuck.
  const autoStarted = useRef(false);
  const [startFailed, setStartFailed] = useState(false);
  const loopNext = loop.next;
  useEffect(() => {
    if (!loop.ready || bookmark === undefined || autoStarted.current) return;
    autoStarted.current = true;
    loopNext().catch(() => setStartFailed(true));
  }, [loop.ready, bookmark, loopNext]);

  // The level of the tune on screen: a picked tune need not be on the rank in effect.
  const shownRank = loop.melody
    ? getLevel(loop.melody.difficultyId).rank
    : picked && pickedPending.current
      ? picked.rank
      : loop.level.rank;
  // What the tune just finished earned, as the server reported it phrase by phrase, and where that leaves the learner.
  const summary = useMemo(() => {
    if (!loop.melody || finishedId !== loop.melody.id) return null;
    return gameSummary(
      earnings[loop.melody.id] ?? { phrases: 0, challenges: 0, allBonus: 0 },
      standing,
    );
  }, [loop.melody, finishedId, earnings, standing]);

  const grade = loop.grade;
  const showFeedback = loop.phase === 'feedback' && !!grade;
  const complete = loop.phase === 'complete';
  const answering = loop.phase === 'awaitingInput';
  // Until the first melody is served the loop sits in `idle`: draw nothing then, or the old idle screen
  // (header, waveform, speed slider) flashes for a second before the answer screen opens.
  const starting = loop.phase === 'idle' && !startFailed;
  const noteCount = loop.phrase?.notes.length ?? 0;
  const notice = noticeFor({
    audioUnavailable: loop.audioUnavailable,
    waiting: loop.waiting !== null,
    helpUnavailable: loop.helpUnavailable,
    checkFailed: loop.checkFailed,
    needsPro: loop.needsPro,
  });
  const stuck = showFeedback && grade!.verdict !== 'correct' && shouldOfferHelp(loop.fails);

  // A flash belongs to the board it was tapped on: gone once the answer view closes.
  useEffect(() => {
    if (!answering) setFlash(null);
  }, [answering]);
  const phraseNo = loop.phraseIndex + 1;
  const phraseTotal = loop.phrases;
  const switchDraft = useCallback(() => {
    const toggled = toggleDraft(draftRef.current);
    setDraft(toggled.state);
    if (!toggled.state.on) setFlash(null);
    if (toggled.track) track('draft_on', { rank, phrase: phraseNo, phrases: phraseTotal });
  }, [setDraft, rank, phraseNo, phraseTotal]);
  // Draft taps only sound (and flash); everything else goes to the answer as before.
  const loopTapFret = loop.tapFret;
  const loopPlayFret = loop.playFret;
  const tapFret = useCallback(
    (position: FretPosition) => {
      if (!draftRef.current.on) {
        loopTapFret(position);
        return;
      }
      loopPlayFret(position);
      setFlash((prev) => ({ position, id: (prev?.id ?? 0) + 1, midi: fretMidi(position) }));
    },
    [loopTapFret, loopPlayFret],
  );

  // The note row's ▶/⏸: pause what sounds, resume what was paused, else sound the phrase again.
  const loopPause = loop.pause;
  const loopResume = loop.resume;
  const transport = useCallback(() => {
    if (loop.replaying) loopPause();
    else if (loop.paused) void loopResume();
    else replay();
  }, [loop.replaying, loop.paused, loopPause, loopResume, replay]);
  const loopSeek = loop.seek;
  const loopSubmit = loop.submitAnswer;
  // Everything the answer screen's note row and Check need (spec 021).
  const phraseFull = noteCount > 0 && loop.answer.length === noteCount;
  const player = useMemo(
    () => ({
      timeline: loop.timeline,
      pausedMs: loop.paused?.ms ?? null,
      position: loop.position,
      selected: loop.cursor,
      onTransport: transport,
      onScrubStart: loopPause,
      onSeek: (index: number) => void loopSeek(index),
      onUndo: loop.undoFret,
      canCheck: phraseFull && !draft.on,
      onCheck: loopSubmit,
    }),
    [
      loop.timeline,
      loop.paused,
      loop.position,
      loop.cursor,
      transport,
      loopPause,
      loopSeek,
      loop.undoFret,
      phraseFull,
      draft.on,
      loopSubmit,
    ],
  );
  // The settings panel (speed, Draft, hear whole, skip, clear) behind the icon in the navigation bar.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The phrase progress in the navigation bar spans what is left between the back arrow and the settings icon,
  // the same on both sides so it stands in the middle of the screen.
  const windowWidth = useWindowDimensions().width;
  const titleWidth = windowWidth - 2 * TITLE_SIDE;
  useEffect(() => {
    if (!answering) setSettingsOpen(false);
  }, [answering]);
  const untouched = loop.answer.length === 0;
  const hint = draft.on
    ? 'Draft: nothing is scored'
    : loop.cursor !== null
      ? `Tap the right fret for note ${loop.cursor + 1}`
      : untouched
        ? 'Tap the first note you heard'
        : undefined;

  return (
    <Screen edges={['bottom']} style={answering ? styles.answerScreen : undefined}>
      {/* Draft is a mode of the answer screen, so its switch sits in the navigation bar, level with the
          back button, only while answering (spec 016). While answering, "Phrase N of M" sits there too,
          to leave the board the room (spec 021). */}
      <Stack.Screen
        options={{
          headerTitleAlign: 'center',
          headerTitle: answering
            ? () => (
                <PhraseProgress
                  phrases={loop.phrases}
                  index={loop.phraseIndex}
                  grades={loop.phraseGrades}
                  stage="phrase"
                  label={hint}
                  compact
                  width={titleWidth}
                />
              )
            : '', // not `undefined`: that falls back to the route name ("practice") instead of the layout's empty title
          headerRight: answering
            ? () => (
                <SettingsButton
                  open={settingsOpen}
                  lit={draft.on}
                  onPress={() => setSettingsOpen((o) => !o)}
                />
              )
            : undefined,
        }}
      />
      {answering || starting ? null : (
        <View style={styles.header}>
          <Kicker>Practice</Kicker>
          <Tag label={`Level ${shownRank} of ${MAX_RANK}`} />
        </View>
      )}

      {notice ? <StatusNotice text={notice} /> : null}

      {loop.melody && loop.phase !== 'idle' && !answering ? (
        <PhraseProgress
          phrases={loop.phrases}
          index={loop.phraseIndex}
          grades={loop.phraseGrades}
          stage={complete ? 'done' : 'phrase'}
        />
      ) : null}

      {complete ? (
        <ScrollView contentContainerStyle={styles.feedback} showsVerticalScrollIndicator={false}>
          <TuneComplete
            title={loop.melody?.title}
            grades={loop.phraseGrades}
            results={loop.tuneGrade?.noteResults}
            game={summary}
          />
          {loop.rankChange ? <RankChangeBanner change={loop.rankChange} /> : null}
        </ScrollView>
      ) : showFeedback ? (
        <ScrollView contentContainerStyle={styles.feedback} showsVerticalScrollIndicator={false}>
          <VerdictBanner grade={grade!} xp={phraseXp[phraseKey]} />
          {stuck ? (
            <StuckHelp
              onFirstNote={showFirstNote}
              onShowAnswer={showAnswer}
              onEasier={loop.level.rank > MIN_RANK ? loop.easier : undefined}
            />
          ) : null}
          <NoteResultChips results={grade!.noteResults} />
          <Fretboard
            taps={loop.answer}
            statuses={tapStatuses(grade!.noteResults)}
            rowHeight={RESULT_FRET_HEIGHT}
          />
        </ScrollView>
      ) : answering ? (
        <FretboardAnswer
          noteCount={noteCount}
          taps={loop.answer}
          onTap={tapFret}
          replaying={loop.replaying}
          hint={loop.hint}
          draft={draft.on}
          flash={flash}
          player={player}
        />
      ) : starting ? null : (
        <PracticeStage phase={loop.phase} />
      )}

      {answering || starting ? null : <SpeedSlider speed={speed} onChange={changeSpeed} />}

      {/* The result screens keep their buttons; the answer screen has none (its row and Check are in the board's
          stage). Fixed height whatever the controls, so the speed slider stays put between phases. */}
      {answering || starting ? null : (
        <View style={styles.controls}>
          {loop.phase === 'idle' && !startFailed ? null : (
            <TransportControls
              phase={loop.phase}
              replaying={loop.replaying}
              paused={loop.paused !== null}
              lastPhrase={loop.phraseIndex + 1 >= loop.phrases}
              onPlay={loop.next}
              onReplay={replay}
              onStopReplay={loop.stopReplay}
              onPause={loop.pause}
              onResume={() => void loopResume()}
              onRetry={loop.retry}
              onNextPhrase={loop.nextPhrase}
              onNext={loop.next}
            />
          )}
        </View>
      )}
      {answering && settingsOpen ? (
        <>
          <Pressable
            accessibilityLabel="Close settings"
            style={[StyleSheet.absoluteFill, styles.scrim]}
            onPress={() => setSettingsOpen(false)}
          />
          <View style={styles.settings}>
            <SettingsPanel
              speed={speed}
              onSpeed={changeSpeed}
              draft={draft.on}
              onToggleDraft={switchDraft}
              onHearWhole={
                untouched && loop.phraseIndex === 0 && loop.phrases > 1 ? hearWhole : undefined
              }
              skipToSaved={
                untouched &&
                loop.savedPhrase !== null &&
                skipTarget(loop.phraseIndex, loop.savedPhrase) !== null
                  ? { label: `Skip to phrase ${loop.savedPhrase + 1}`, onPress: loop.skipToSaved }
                  : undefined
              }
              onClear={untouched ? undefined : loop.clearFrets}
              onClose={() => setSettingsOpen(false)}
            />
          </View>
        </>
      ) : null}
      <RankUpModal rank={rankUpName} onClose={() => setRankUpName(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  feedback: { gap: 18, paddingVertical: 8 },
  controls: { minHeight: 52, justifyContent: 'flex-end' },
  // The answer screen gives the board every dp it can: tighter padding, the rest is in the navigation bar.
  // Dims the board behind the settings panel, so the panel stands off it.
  scrim: { backgroundColor: withAlpha(colors.bg, 0.6) },
  settings: { position: 'absolute', top: 4, left: 16, right: 16 },
  answerScreen: { paddingTop: 8, paddingBottom: 16 },
});
