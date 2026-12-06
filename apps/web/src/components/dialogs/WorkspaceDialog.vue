<script setup lang="ts">
/**
 * A workspace's name and settings: "New workspace…" asks for a name,
 * the settings cog edits the name and how the editor's text looks, and
 * offers deleting the workspace when it isn't the only one.
 * `open` resolves with what was chosen, or `undefined` when cancelled.
 */
import { ref, shallowRef, useId } from "vue";
import type { WorkspaceSettings } from "@mycel/store";

export interface WorkspaceChoice {
  name: string;
  settings: WorkspaceSettings;
}

const id = useId();
const dialog = ref<HTMLDialogElement>();
const creating = shallowRef(false);
const name = ref("");
const editorLook = ref<WorkspaceSettings["editorLook"]>("template");
const deletable = shallowRef(false);
let settle: ((choice: WorkspaceChoice | "delete" | undefined) => void) | undefined;

const looks: { id: WorkspaceSettings["editorLook"]; label: string; detail: string }[] = [
  {
    id: "template",
    label: "Like the template",
    detail: "The editor's text uses the template's body font and heading styles, close to the PDF.",
  },
  {
    id: "mycel",
    label: "Mycel's own look",
    detail: "The editor always uses Mycel's font and headings. Rendered blocks still show the template.",
  },
];

/**
 * Ask for a new workspace (`current` absent) or edit one. With `canDelete`,
 * the dialog offers "Delete workspace…", which resolves with `"delete"`.
 */
function open(current?: WorkspaceChoice, canDelete = false): Promise<WorkspaceChoice | "delete" | undefined> {
  settle?.(undefined);
  creating.value = !current;
  deletable.value = !!current && canDelete;
  name.value = current?.name ?? "";
  editorLook.value = current?.settings.editorLook ?? "template";
  dialog.value?.showModal();
  return new Promise((resolve) => (settle = resolve));
}

function onSubmit() {
  const trimmed = name.value.trim();
  settle?.(trimmed ? { name: trimmed, settings: { editorLook: editorLook.value } } : undefined);
  settle = undefined;
}

function onDelete() {
  settle?.("delete");
  settle = undefined;
  dialog.value?.close();
}

function onClose() {
  settle?.(undefined);
  settle = undefined;
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="workspace-dialog m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    @close="onClose"
  >
    <form method="dialog" class="flex flex-col gap-4" @submit="onSubmit">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">{{ creating ? "New workspace" : "Workspace settings" }}</h1>
      <label class="flex flex-col gap-1">
        <span class="text-sm font-medium">Name</span>
        <input
          v-model="name"
          type="text"
          name="workspace-name"
          required
          autocomplete="off"
          class="min-h-target rounded-md border border-line bg-canvas px-3 py-1.5 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-accent"
          autofocus
        />
      </label>
      <fieldset v-if="!creating" class="m-0 flex flex-col gap-1 border-0 p-0">
        <legend class="mb-1 text-sm font-medium">Editor text</legend>
        <label
          v-for="look in looks"
          :key="look.id"
          class="editor-look flex cursor-pointer gap-3 rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input v-model="editorLook" type="radio" name="editor-look" :value="look.id" class="mt-1 accent-accent" />
          <span class="flex flex-col">
            <span class="font-medium">{{ look.label }}</span>
            <span class="text-sm text-muted">{{ look.detail }}</span>
          </span>
        </label>
      </fieldset>
      <p v-else class="m-0 text-sm text-muted">A workspace has its own pages, templates and settings, kept on this device.</p>
      <div class="dialog-actions flex justify-end gap-2">
        <button
          v-if="deletable"
          type="button"
          class="delete-workspace me-auto min-h-target cursor-pointer rounded-md border border-transparent bg-transparent px-3 py-2 text-danger [font:inherit] hover:border-danger"
          @click="onDelete"
        >
          Delete workspace…
        </button>
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit]"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit]"
        >
          {{ creating ? "Create" : "Save" }}
        </button>
      </div>
    </form>
  </dialog>
</template>
