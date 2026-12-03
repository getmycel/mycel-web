<script setup lang="ts">
/**
 * The toasts from `useToasts`, stacked at the top of the window below the
 * safe area. Tapping a toast dismisses it; the space around the toasts lets
 * clicks through. Not a live region: the app's announcer already speaks each
 * message, so only the dismiss button is exposed.
 */
import type { Toast } from "../../composables/useToasts";

const props = defineProps<{ toasts: readonly Toast[] }>();
const emit = defineEmits<{ dismiss: [id: number] }>();
</script>

<template>
  <div
    class="toast-stack pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-center gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top,0px))]"
  >
    <TransitionGroup name="toast">
      <button
        v-for="toast in props.toasts"
        :key="toast.id"
        type="button"
        class="toast pointer-events-auto flex min-h-target max-w-[min(32rem,100%)] cursor-pointer items-center gap-3 rounded-lg bg-ink py-2 ps-4 pe-3 text-start text-base font-medium text-canvas shadow-xl [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        :class="{ 'border-s-4 border-danger': toast.error }"
        :aria-label="`Dismiss: ${toast.text}`"
        @click="emit('dismiss', toast.id)"
      >
        <span class="min-w-0 break-words">{{ toast.text }}</span>
        <span class="shrink-0 text-xl leading-none opacity-70" aria-hidden="true">×</span>
      </button>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 150ms ease,
    translate 150ms ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  translate: 0 -0.5rem;
}
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
  }
}
</style>
