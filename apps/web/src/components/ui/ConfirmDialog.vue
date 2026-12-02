<script setup lang="ts">
/**
 * A confirmation for destructive actions: a native modal dialog with the
 * safe action focused first. `ask()` resolves with whether the user agreed.
 */
import { ref, useId } from "vue";

const props = defineProps<{
  title: string;
  /** The destructive action's label, e.g. "Delete page". */
  confirmLabel: string;
  /** The safe action's label (default "Cancel"). */
  cancelLabel?: string;
  /** A third choice between the two (`choose()` answers `"alternative"`), e.g. "Don't save". */
  alternativeLabel?: string;
}>();

const id = useId();
const dialog = ref<HTMLDialogElement>();
export type Choice = "confirm" | "alternative" | "cancel";
let answer: ((choice: Choice) => void) | undefined;

/** Which button closed the dialog (Esc is `cancel`). */
function choose(): Promise<Choice> {
  dialog.value?.showModal();
  return new Promise((resolve) => (answer = resolve));
}

async function ask(): Promise<boolean> {
  return (await choose()) === "confirm";
}

function onClose() {
  const el = dialog.value;
  if (!el) return;
  const value = el.returnValue;
  const choice: Choice = value === "confirm" || value === "alternative" ? value : "cancel";
  // Esc sets no value; browsers differ on clearing the previous one.
  el.returnValue = "";
  answer?.(choice);
  answer = undefined;
}

defineExpose({ ask, choose });
</script>

<template>
  <dialog
    ref="dialog"
    class="confirm-dialog m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:overflow-hidden [&::backdrop]:bg-black/40 [&::backdrop]:[overscroll-behavior:contain]"
    :aria-labelledby="`${id}-title`"
    @close="onClose"
  >
    <h1 :id="`${id}-title`" class="m-0 mb-2 text-[1.15rem]">{{ props.title }}</h1>
    <slot />
    <form method="dialog" class="dialog-actions mt-4 flex justify-end gap-2">
      <button
        value="confirm"
        class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {{ props.confirmLabel }}
      </button>
      <button
        v-if="props.alternativeLabel"
        value="alternative"
        class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {{ props.alternativeLabel }}
      </button>
      <button
        value="cancel"
        class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        autofocus
      >
        {{ props.cancelLabel ?? "Cancel" }}
      </button>
    </form>
  </dialog>
</template>
