/**
 * The family name inside a font file (its `name` table), so an uploaded font
 * can be registered with the page under the name Typst knows it by. Covers
 * TrueType/OpenType files and the first font of a collection.
 */

/** Typographic family (16) when present, else the family (1). */
const FAMILY_IDS = [16, 1];

function utf16be(view: DataView, at: number, length: number): string {
  let text = "";
  for (let i = 0; i + 1 < length; i += 2) text += String.fromCharCode(view.getUint16(at + i));
  return text;
}

/** The font's family name, or `undefined` when the file isn't a font this reads. */
export function fontFamilyName(bytes: Uint8Array): string | undefined {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let font = 0;
    // A collection (`ttcf`): the first font's offset table.
    if (view.getUint32(0) === 0x74746366) font = view.getUint32(12);
    const tables = view.getUint16(font + 4);
    for (let t = 0; t < tables; t++) {
      const record = font + 12 + t * 16;
      if (view.getUint32(record) !== 0x6e616d65) continue; // "name"
      const table = view.getUint32(record + 8);
      const count = view.getUint16(table + 2);
      const strings = table + view.getUint16(table + 4);
      const names = new Map<number, string>();
      for (let n = 0; n < count; n++) {
        const at = table + 6 + n * 12;
        const platform = view.getUint16(at);
        const encoding = view.getUint16(at + 2);
        const language = view.getUint16(at + 4);
        const id = view.getUint16(at + 6);
        const length = view.getUint16(at + 8);
        const offset = strings + view.getUint16(at + 10);
        // Windows Unicode, English (US) is the name every tool reads.
        if (platform === 3 && (encoding === 1 || encoding === 10) && language === 0x409 && !names.has(id)) {
          names.set(id, utf16be(view, offset, length));
        }
      }
      for (const id of FAMILY_IDS) {
        const name = names.get(id)?.trim();
        if (name) return name;
      }
    }
  } catch {
    // Truncated or not a font: no name.
  }
  return undefined;
}
