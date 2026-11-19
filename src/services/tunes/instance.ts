// The running app's tunes (spec 024): the catalog on the device, the audio cache, and the background refresh. `startTunes`
// is called once at launch: it fills the library from what the device already has (fast, offline) and then, without
// blocking anything, asks the server for a newer catalog, drops clips that are no longer wanted and fetches the next ones.
import { keyValueOverRowStore } from '../../lib/deviceId';
import { getIdentity } from '../rewards/instance';
import { KEY_VALUE_TABLE, defaultRowStore } from '../storage/db';
import { createAudioCache, type AudioCache } from './audioCache';
import { createCatalogService, type CatalogService } from './catalog';
import { expoFileService } from './fileSystem';
import { setLibrary, getLibrary } from './library';
import { SHIPPED_HASHES, SHIPPED_TUNES } from './shippedTunes';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

let cache: AudioCache | undefined;
let catalog: CatalogService | undefined;

export function getAudioCache(): AudioCache {
  return (cache ??= createAudioCache({ files: expoFileService(), bundledHashes: SHIPPED_HASHES }));
}

function getCatalog(): CatalogService {
  return (catalog ??= createCatalogService({
    apiUrl: API_URL,
    kv: keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE),
    shipped: SHIPPED_TUNES,
    // Spec 025: a Pro learner's catalog has every tune unlocked; the server knows who asks by the token.
    getToken: () => getIdentity().token(),
  }));
}

let started: Promise<void> | undefined;

/** Fill the library from the device (so screens can render at once), then refresh in the background. Once per launch. */
export function startTunes(level: () => Promise<number>): Promise<void> {
  return (started ??= (async () => {
    const svc = getCatalog();
    setLibrary(await svc.load());
    void (async () => {
      if (await svc.refresh()) setLibrary(await svc.load());
      const tunes = getLibrary();
      await getAudioCache().sweep(tunes);
      await getAudioCache().prefetch(tunes, await level());
    })().catch(() => undefined);
  })());
}

/**
 * Ask the server for the catalog again (the learner's Pro changed, so which tunes are locked did): the library is replaced
 * when it differs, and the clips of `level` (when given) are fetched for tunes that just opened.
 */
export async function refreshTunes(level?: () => Promise<number>): Promise<void> {
  try {
    const svc = getCatalog();
    if (await svc.refresh()) setLibrary(await svc.load());
    if (level) await getAudioCache().prefetch(getLibrary(), await level());
  } catch {
    // the catalog stays as it was
  }
}

/** Fetch the clips of `level` and the next one (the level in use changed). */
export function prefetchLevel(level: number): void {
  void getAudioCache()
    .prefetch(getLibrary(), level)
    .catch(() => undefined);
}
