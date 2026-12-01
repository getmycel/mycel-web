/** Shared page-tree state and actions for Sidebar and recursive TreeNode rows. */
import type { PageMeta } from "@mycel/store";
import type { InjectionKey, Ref } from "vue";

export interface PageTreeContext {
  currentId: Ref<string | undefined>;
  children(parentId: string | null): PageMeta[];
  isExpanded(id: string): boolean;
  open(id: string): void;
  /** Open `id` in the other pane, creating it if the view isn't split. */
  openToSide(id: string): void;
  toggle(id: string): void;
  add(parentId: string | null, kind: "page" | "folder"): void;
  rename(id: string, title: string): void;
  star(id: string, starred: boolean): void;
  remove(id: string): void;
  /** Keyboard alternative to dragging: one step among siblings, or out. */
  moveStep(id: string, step: "up" | "down" | "out"): void;
}

export const PageTreeKey: InjectionKey<PageTreeContext> = Symbol("mycel:page-tree");
