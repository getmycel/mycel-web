/**
 * Where the workspace is kept on this device: IndexedDB in the browser,
 * SQLite in the Tauri app (`native-store.ts`, loaded only there), memory for
 * benchmarks. One instance per app, shared by the workspace and page files.
 */
import {
  type AssetStore,
  type DocStorage,
  indexedDbAssets,
  indexedDbStorage,
  memoryAssets,
  memoryStorage,
} from "@mycel/store";
import { isTauri } from "./connect";
import { embedded } from "./embed";

export interface LocalStores {
  docs: DocStorage;
  assets: AssetStore;
}

let shared: LocalStores | undefined;

/**
 * The app's stores; `inMemory` gives fresh in-memory ones (benchmarks). The
 * embed (`embed.ts`) shares one in-memory pair: it must never touch the
 * workspace the normal app keeps on this origin.
 */
export function localStores(inMemory = false): LocalStores {
  if (inMemory) return { docs: memoryStorage(), assets: memoryAssets() };
  if (embedded) return (shared ??= { docs: memoryStorage(), assets: memoryAssets() });
  shared ??= isTauri() ? nativeStores() : { docs: indexedDbStorage(), assets: indexedDbAssets() };
  return shared;
}

/** The SQLite stores, once the old IndexedDB data has been copied over. */
function nativeStores(): LocalStores {
  const ready = import("./native-store").then(async (m) => {
    await m.copyFromIndexedDb();
    return { docs: m.nativeDocStorage(), assets: m.nativeAssets() };
  });
  return {
    docs: {
      open: async (name, doc) => (await ready).docs.open(name, doc),
      remove: async (name) => (await ready).docs.remove(name),
    },
    assets: {
      put: async (bytes) => (await ready).assets.put(bytes),
      get: async (key) => (await ready).assets.get(key),
      delete: async (key) => (await ready).assets.delete(key),
      keys: async () => (await ready).assets.keys(),
    },
  };
}
