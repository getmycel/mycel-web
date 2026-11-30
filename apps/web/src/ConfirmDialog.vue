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
}>();

const id = useId();
const dialog = ref<HTMLDialogElement>();
let answer: ((agreed: boolean) => void) | undefined;

function ask(): Promise<boolean> {
  dialog.value?.showModal();
  return new Promise((resolve) => (answer = resolve));
}

function onClose() {
  const el = dialog.value;
  if (!el) return;
  const agreed = el.returnValue === "confirm";
  // Esc sets no value; browsers differ on clearing the previous one.
  el.returnValue = "";
  answer?.(agreed);
  answer = undefined;
}

defineExpose({ ask });
</script>

<template>
  <dialog ref="dialog" class="confirm-dialog" :aria-labelledby="`${id}-title`" @close="onClose">
    <h1 :id="`${id}-title`">{{ props.title }}</h1>
    <slot />
    <form method="dialog" class="dialog-actions">
      <button value="confirm">{{ props.confirmLabel }}</button>
      <button value="cancel" class="primary" autofocus>{{ props.cancelLabel ?? "Cancel" }}</button>
    </form>
  </dialog>
</template>
