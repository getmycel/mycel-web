/**
 * A `.mycel` file's preview image: its first page as a PNG, stored in the
 * zip as `.mycel/thumbnail.png` (see `exportBundle`), for file browsers and lists.
 */
import type { PreviewPage } from "../composables/useEngineClient";

/** The thumbnail's width in pixels; its height follows the page. */
export const THUMBNAIL_WIDTH = 512;

/** The last thumbnail made, by page key: reports of an unchanged page reuse it. */
let last: { key: string; png: Uint8Array<ArrayBuffer> } | undefined;

/**
 * Page 1 of `pages` (the engine's last compile) as a PNG on white, or
 * `undefined` when there's no page or the browser can't draw it. Typst's
 * SVG draws text as paths and inlines images, so no fonts are needed.
 */
export async function pageThumbnail(pages: readonly PreviewPage[]): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const page = pages[0];
  if (!page || typeof document === "undefined") return undefined;
  if (last?.key === page.key) return last.png;
  const url = URL.createObjectURL(new Blob([page.svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = THUMBNAIL_WIDTH;
    canvas.height = Math.max(1, Math.round((THUMBNAIL_WIDTH * image.naturalHeight) / image.naturalWidth));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return undefined;
    const png = new Uint8Array(await blob.arrayBuffer());
    last = { key: page.key, png };
    return png;
  } catch {
    // No thumbnail is better than no file.
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}
