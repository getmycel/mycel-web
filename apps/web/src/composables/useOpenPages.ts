/**
 * Open page documents shared between editor panes. Two panes showing the
 * same page must edit one `Y.Doc`: two copies on the same stored document
 * wouldn't see each other's edits. Each `open` is a reference; the document
 * closes when the last one is closed.
 */
import type { OpenPage, Workspace } from "@mycel/store";

export interface OpenPages {
  /**
   * Open page `id` in `workspace`, sharing the document with every other
   * holder. Close the returned handle (once) to let go of it.
   */
  open(workspace: Workspace, id: string): Promise<OpenPage>;
}

interface Entry {
  page: Promise<OpenPage>;
  holders: number;
}

export function useOpenPages(): OpenPages {
  const entries = new Map<string, Entry>();

  async function open(workspace: Workspace, id: string): Promise<OpenPage> {
    let entry = entries.get(id);
    if (!entry) {
      entry = { page: workspace.openPage(id), holders: 0 };
      entries.set(id, entry);
      const failed = entry;
      // A page that failed to open isn't kept for the next caller.
      failed.page.catch(() => entries.get(id) === failed && entries.delete(id));
    }
    entry.holders++;
    const held = entry;
    const page = await held.page;
    let closed = false;
    return {
      ...page,
      close: async () => {
        if (closed) return;
        closed = true;
        if (--held.holders > 0) return;
        if (entries.get(id) === held) entries.delete(id);
        await page.close();
      },
    };
  }

  return { open };
}
