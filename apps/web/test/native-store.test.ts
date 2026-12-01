import { describe, expect, test } from "bun:test";
import { decodeUpdates } from "../src/native-store";

/** The bytes `store_doc_load` sends: the last sequence number, then framed updates. */
function encode(lastSeq: number, updates: Uint8Array[]): ArrayBuffer {
  const size = 8 + updates.reduce((sum, update) => sum + 4 + update.byteLength, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setBigInt64(0, BigInt(lastSeq), true);
  let offset = 8;
  for (const update of updates) {
    view.setUint32(offset, update.byteLength, true);
    bytes.set(update, offset + 4);
    offset += 4 + update.byteLength;
  }
  return bytes.buffer;
}

describe("decodeUpdates", () => {
  test("decodeUpdates_should_read_the_sequence_and_every_update", () => {
    const decoded = decodeUpdates(encode(7, [new Uint8Array([1, 2]), new Uint8Array(), new Uint8Array([3])]));
    expect(decoded.lastSeq).toBe(7);
    expect(decoded.updates.map((update) => [...update])).toEqual([[1, 2], [], [3]]);
  });

  test("decodeUpdates_should_return_nothing_for_a_document_never_saved", () => {
    expect(decodeUpdates(encode(0, []))).toEqual({ lastSeq: 0, updates: [] });
  });
});
