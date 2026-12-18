<!-- An amber notice box; the sh-notice class carries the look. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    role,
    children,
  }: {
    title: string;
    role?: "status" | "alert";
    children: Snippet;
  } = $props();
</script>

<div class="sh-notice" {role}>
  <p class="title">{title}</p>
  {@render children()}
</div>

<style>
  .title {
    margin: 0;
    font-weight: var(--sh-weight-bold);
    font-size: var(--sh-text-md);
  }
</style>
