<script setup lang="ts">
/**
 * Which starter of a template package to begin with, when it has several
 * (a thesis and a long report from one package, say). `pick()` resolves with
 * the chosen starter's entrypoint, or `null` when cancelled.
 */
import type { TemplateChoice } from "@mycel/engine";
import { ref, shallowRef, useId } from "vue";

const id = useId();
const dialog = ref<HTMLDialogElement>();
const spec = shallowRef("");
const starters = shallowRef<readonly TemplateChoice[]>([]);
const chosen = ref("");
let answer: ((entrypoint: string | null) => void) | undefined;

function pick(forSpec: string, choices: readonly TemplateChoice[]): Promise<string | null> {
  spec.value = forSpec;
  starters.value = choices;
  chosen.value = choices[0]?.entrypoint ?? "";
  dialog.value?.showModal();
  return new Promise((resolve) => (answer = resolve));
}

function onClose() {
  const el = dialog.value;
  const picked = el?.returnValue === "create" ? chosen.value : null;
  if (el) el.returnValue = "";
  answer?.(picked);
  answer = undefined;
}

defineExpose({ pick });
</script>

<template>
  <dialog
    ref="dialog"
    class="starter-dialog m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    @close="onClose"
  >
    <form method="dialog" class="flex flex-col gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Which template?</h1>
      <p class="m-0 text-sm text-muted">{{ spec }} has {{ starters.length }} templates.</p>
      <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
        <legend class="sr-only">Template</legend>
        <label
          v-for="starter in starters"
          :key="starter.entrypoint"
          class="starter-choice flex cursor-pointer gap-3 rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input v-model="chosen" type="radio" name="starter" :value="starter.entrypoint" class="mt-1 accent-accent" />
          <span class="flex flex-col">
            <span class="font-medium">{{ starter.name }}</span>
            <span class="text-sm text-muted">{{ starter.entrypoint }}</span>
          </span>
        </label>
      </fieldset>
      <div class="dialog-actions flex justify-end gap-2">
        <button value="cancel" class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit]">
          Cancel
        </button>
        <button
          value="create"
          class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit]"
          autofocus
        >
          Create page
        </button>
      </div>
    </form>
  </dialog>
</template>
