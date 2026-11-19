// The catalog devices download (spec 024, GET /api/melodies): every visible tune, without its answer notes.
import { createHash } from 'node:crypto';
import { LOCAL_ANSWER_MAX_LEVEL } from '../game/config.js';
import { movesOf, type Moves } from './moves.js';
import { parseNotes } from './notes.js';
import { isVisible } from './validate.js';
import type { Tune } from './store.js';

export interface CatalogTune {
  id: string;
  title: string;
  level: number;
  tempo_bpm: number;
  phrases: number[];
  /** Each note's length in beats, in order: the rhythm the app needs to time a phrase. Never the pitches. */
  beats: number[];
  /**
   * The answer (midi, in order) — only for tunes up to LOCAL_ANSWER_MAX_LEVEL, which the app grades itself so a new
   * learner can play at once. Absent for every other tune: those are graded by the server alone.
   */
  answer?: number[];
  /** How many moves of each kind the tune holds (counts only), for picking tunes to practise a kind of jump. */
  moves: Moves;
  scale: string;
  /** Spec 025: true when the asker is a free learner and the tune is above the free level. Its audio is then withheld. */
  locked: boolean;
  audio_url: string | null;
  audio_sha256: string | null;
  audio_bytes: number;
}

/** What the catalog needs to know about the asker (spec 025). */
export interface CatalogView {
  enforced: boolean;
  freeMaxLevel: number;
  pro: boolean;
}

/** Nothing locked: the view while the paywall is not enforced. */
export const OPEN_VIEW: CatalogView = { enforced: false, freeMaxLevel: 9, pro: true };

export interface Catalog {
  etag: string;
  tunes: CatalogTune[];
  freeMaxLevel: number;
  enforced: boolean;
}

export function buildCatalog(all: readonly Tune[], view: CatalogView = OPEN_VIEW): Catalog {
  const lockedAt = (level: number) => view.enforced && !view.pro && level > view.freeMaxLevel;
  const tunes = all
    .filter(isVisible)
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id))
    .map(
      (t): CatalogTune => ({
        id: t.id,
        title: t.title,
        level: t.level,
        tempo_bpm: t.tempoBpm,
        phrases: t.phrases,
        beats: (parseNotes(t.notes) ?? []).map((n) => n.beats),
        moves: movesOf(t.notes, t.phrases),
        ...(!lockedAt(t.level) && t.level <= LOCAL_ANSWER_MAX_LEVEL ? { answer: (parseNotes(t.notes) ?? []).map((n) => n.midi) } : {}),
        scale: t.scale,
        locked: lockedAt(t.level),
        audio_url: lockedAt(t.level) ? null : (t.audioUrl as string),
        audio_sha256: lockedAt(t.level) ? null : (t.audioSha256 as string),
        audio_bytes: lockedAt(t.level) ? 0 : (t.audioBytes ?? 0),
      }),
    );
  // The fingerprint covers what the asker sees, so a free cache can never be told "not modified" about a Pro answer.
  const freeMaxLevel = view.freeMaxLevel;
  const etag = createHash('sha256').update(JSON.stringify({ tunes, enforced: view.enforced, freeMaxLevel })).digest('hex').slice(0, 16);
  return { etag, tunes, freeMaxLevel, enforced: view.enforced };
}
