/**
 * Workspace-wide page actions: adding, moving, renaming and deleting tree
 * items. They span the panes (deleting a page closes it wherever it is
 * open), so they live at the app level. Each pane's `DocumentSession` keeps
 * its own page, editor and engine.
 */
import type { PaneHandle } from "../components/pane/context";
import type { WorkspaceState } from "./useWorkspace";

export interface WorkspaceActionsOptions {
  workspace: WorkspaceState;
  /** The focused pane: new pages open there, and it owns the status line. */
  focused(): PaneHandle | undefined;
  /** Every pane that may hold a page document. */
  panes(): PaneHandle[];
  /** Show `text` in the status line and announce it. */
  notify(text: string): void;
}

export interface WorkspaceActions {
  /**
   * "+" and "New …" in the sidebar: a page opens in the focused pane, a
   * folder appears in the tree.
   */
  addNode(parentId: string | null, kind: "page" | "folder"): Promise<void>;
  /** Drag-and-drop and the Move commands; the status region says where it went. */
  moveNode(id: string, parentId: string | null, beforeId?: string): void;
  /** An empty title makes the page title follow the editor content again. */
  renameNode(id: string, title: string): void;
  /** Delete without asking; the dialog owner confirms first. */
  deleteNode(id: string): Promise<void>;
}

export function useWorkspaceActions(options: WorkspaceActionsOptions): WorkspaceActions {
  const { workspace, notify } = options;

  async function addNode(parentId: string | null, kind: "page" | "folder") {
    if (kind === "folder") {
      workspace.createFolder("New folder", parentId);
      return;
    }
    const pane = options.focused();
    if (!pane) return;
    const id = await pane.documents.createPage(undefined, parentId);
    if (id) pane.startWithTitle();
  }

  function moveNode(id: string, parentId: string | null, beforeId?: string) {
    const node = workspace.get(id);
    if (!node) return;
    if (!workspace.move(id, parentId, beforeId)) {
      notify(`Can't move ${node.title} into itself`);
      return;
    }
    const parent = parentId ? workspace.get(parentId)?.title : undefined;
    const siblings = workspace.children(parentId);
    const position = siblings.findIndex((p) => p.id === id) + 1;
    notify(`Moved ${node.title} to ${parent ? `“${parent}”` : "the top level"}, position ${position} of ${siblings.length}`);
  }

  function renameNode(id: string, title: string) {
    if (title) return workspace.rename(id, title);
    // An empty name lets the page follow its content again; take the title
    // from the pane that shows it, if any.
    const showing = options.panes().find((pane) => pane.documents.pageId.value === id);
    workspace.followContent(id, showing?.autoTitle());
  }

  async function deleteNode(id: string) {
    const ws = workspace.workspace.value;
    const target = workspace.get(id);
    if (!ws || !target) return;
    // Pages the delete takes with it (the page itself and its descendants).
    const affected = options.panes().filter((pane) => {
      const page = pane.documents.pageId.value;
      return !!page && ws.isWithin(page, id);
    });
    // The pages' storage must let go before they can be deleted.
    for (const pane of affected) await pane.documents.close();
    if (workspace.currentId.value && ws.isWithin(workspace.currentId.value, id)) {
      workspace.currentId.value = undefined;
    }
    await workspace.remove(id);
    // The deleted pages' files go too, unless another page has the same ones.
    void options.focused()?.pageFiles.collect().catch(() => undefined);
    const focused = options.focused();
    if (!focused || !affected.includes(focused)) return;
    // The focused pane shows a page again; a pane that isn't focused stays empty.
    const next = workspace.recent(1)[0]?.id;
    if (next) await focused.documents.open(next);
    else await focused.documents.createPage();
  }

  return { addNode, moveNode, renameNode, deleteNode };
}
