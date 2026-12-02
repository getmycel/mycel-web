/**
 * The workspace's storage in the Tauri app: SQLite behind the app's
 * `store_*` commands (`apps/desktop-mobile/src-tauri/src/store.rs`), as a
 * `DocStorage` and an `AssetStore`. Bytes cross as raw IPC bodies.
 *
 * A document is stored as its Yjs updates. Updates made while a write is
 * under way are merged into the next write, so typing costs at most one
 * write in flight. Documents with many updates are compacted into one
 * snapshot when loaded.
 *
 * The app used IndexedDB before; its data is copied over once, on the
 * first start with SQLite. The IndexedDB copy stays as it was.
 */
import { type AssetStore, type DocStorage, assetKey, indexedDbAssets, readIndexedDbDoc } from "@mycel/store";
import { invoke } from "@tauri-apps/api/core";
import * as Y from "yjs";

const header = (value: string | number) => encodeURIComponent(String(value));

function invokeBytes<T>(command: string, data: Uint8Array, headers: Record<string, string | number>) {
  const encoded = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, header(v)]));
  return invoke<T>(command, data, { headers: encoded });
}

/**
 * A bytes reply: an `ArrayBuffer`, or (where Tauri replies through `eval`
 * instead of a channel) the same bytes as an array of numbers.
 */
export function replyBytes(reply: ArrayBuffer | number[]): ArrayBuffer {
  return Array.isArray(reply) ? new Uint8Array(reply).buffer : reply;
}

/** Loading a document with more updates than this compacts them into one. */
const COMPACT_AFTER = 64;

/** Updates applied from storage: they are not saved again. */
const FROM_STORAGE = Symbol("mycel-sqlite");

/** The `store_doc_load` reply: the last sequence number, then length-prefixed updates. */
export function decodeUpdates(buffer: ArrayBuffer): { lastSeq: number; updates: Uint8Array[] } {
  const view = new DataView(buffer);
  const lastSeq = buffer.byteLength >= 8 ? Number(view.getBigInt64(0, true)) : 0;
  const updates: Uint8Array[] = [];
  let offset = 8;
  while (offset + 4 <= buffer.byteLength) {
    const length = view.getUint32(offset, true);
    offset += 4;
    updates.push(new Uint8Array(buffer, offset, length));
    offset += length;
  }
  return { lastSeq, updates };
}

/** Documents in the app's SQLite database. */
export function nativeDocStorage(): DocStorage {
  return {
    async open(name, doc) {
      const loaded = decodeUpdates(replyBytes(await invoke<ArrayBuffer | number[]>("store_doc_load", { name })));
      doc.transact(() => {
        for (const update of loaded.updates) Y.applyUpdate(doc, update, FROM_STORAGE);
      }, FROM_STORAGE);
      if (loaded.updates.length > COMPACT_AFTER) {
        await invokeBytes("store_doc_compact", Y.encodeStateAsUpdate(doc), { name, through: loaded.lastSeq });
      }

      let queue: Uint8Array[] = [];
      let writing: Promise<void> | undefined;
      async function drain() {
        while (queue.length) {
          const batch = queue;
          queue = [];
          const update = batch.length === 1 ? batch[0] : Y.mergeUpdates(batch);
          try {
            await invokeBytes("store_doc_append", update, { name });
          } catch (error) {
            // Keep it for the next attempt, made with the next change.
            queue.unshift(update);
            console.error(`saving ${name} failed:`, error);
            break;
          }
        }
        writing = undefined;
      }
      const save = (update: Uint8Array, origin: unknown) => {
        if (origin === FROM_STORAGE) return;
        queue.push(update);
        writing ??= drain();
      };
      doc.on("update", save);
      return {
        async close() {
          doc.off("update", save);
          await writing;
          if (queue.length) await drain();
        },
      };
    },
    remove: (name) => invoke("store_doc_remove", { name }),
  };
}

/** Assets in the app's SQLite database. */
export function nativeAssets(): AssetStore {
  return {
    async put(bytes) {
      const key = await assetKey(bytes);
      await invokeBytes("store_asset_put", bytes, { key });
      return key;
    },
    async get(key) {
      try {
        return { bytes: new Uint8Array(replyBytes(await invoke<ArrayBuffer | number[]>("store_asset_get", { key }))) };
      } catch (error) {
        if (error === "missing") return undefined;
        throw error;
      }
    },
    delete: (key) => invoke("store_asset_delete", { key }),
    keys: () => invoke<string[]>("store_asset_keys"),
  };
}

const MIGRATED = "indexeddb-copied";

/**
 * Copy the workspace from IndexedDB (where the app kept it before SQLite)
 * into SQLite, once. Runs before the workspace opens.
 */
export async function copyFromIndexedDb(): Promise<void> {
  if (await invoke<string | null>("store_meta", { key: MIGRATED })) return;
  if (typeof indexedDB !== "undefined") {
    const index = await readIndexedDbDoc("mycel-index");
    if (index) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, index);
      const pages = [...doc.getMap<{ kind?: string }>("pages").entries()];
      doc.destroy();
      await invokeBytes("store_doc_append", index, { name: "mycel-index" });
      for (const [id, meta] of pages) {
        if (meta.kind === "folder") continue;
        const name = `mycel-page-${id}`;
        const page = await readIndexedDbDoc(name);
        if (page) await invokeBytes("store_doc_append", page, { name });
      }
      const assets = indexedDbAssets();
      for (const key of await assets.keys()) {
        const asset = await assets.get(key);
        if (asset) await invokeBytes("store_asset_put", asset.bytes, { key });
      }
    }
  }
  await invoke("store_set_meta", { key: MIGRATED, value: new Date().toISOString() });
}
