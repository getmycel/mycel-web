/**
 * A `.tar.gz` writer for Typst packages (the format the engine loads them
 * from). No app imports, so the Vite config can pack plugins with it too.
 */
import { gzipSync, strToU8 } from "fflate";

/** Write `value` as a zero-padded octal tar header field of `width` bytes (with its NUL). */
function octal(header: Uint8Array, offset: number, width: number, value: number) {
  header.set(strToU8(value.toString(8).padStart(width - 1, "0")), offset);
}

/** Split a path into ustar's `prefix` (≤155 bytes) and `name` (≤100 bytes). */
function ustarName(path: string): [prefix: Uint8Array, name: Uint8Array] {
  const bytes = strToU8(path);
  if (bytes.length <= 100) return [new Uint8Array(), bytes];
  for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
    const prefix = strToU8(path.slice(0, i));
    const name = strToU8(path.slice(i + 1));
    if (prefix.length <= 155 && name.length <= 100) return [prefix, name];
  }
  throw new Error(`the path ${path} is too long to pack`);
}

/** A `.tar.gz` of `files` (regular files only, ustar format). */
export function tarGz(files: readonly { path: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const blocks: Uint8Array[] = [];
  for (const { path, data } of files) {
    const header = new Uint8Array(512);
    const [prefix, name] = ustarName(path);
    header.set(name, 0);
    octal(header, 100, 8, 0o644); // mode
    octal(header, 108, 8, 0); // uid
    octal(header, 116, 8, 0); // gid
    octal(header, 124, 12, data.length); // size
    octal(header, 136, 12, 0); // mtime: fixed, so the same files give the same archive
    header.fill(0x20, 148, 156); // checksum counts as spaces while summing
    header[156] = 0x30; // regular file
    header.set(strToU8("ustar\u000000"), 257);
    header.set(prefix, 345);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.set(strToU8(`${sum.toString(8).padStart(6, "0")}\u0000 `), 148);
    blocks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024)); // two empty blocks end the archive
  const tar = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const block of blocks) {
    tar.set(block, at);
    at += block.length;
  }
  return gzipSync(tar, { mtime: 0 }) as Uint8Array<ArrayBuffer>;
}
