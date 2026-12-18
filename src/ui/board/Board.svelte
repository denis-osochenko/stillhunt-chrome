<!-- Stub: the board fills this in (board HLD §5). -->
<script lang="ts">
  import AppHeader from "../app/AppHeader.svelte";
</script>

<AppHeader>
  {#snippet subtitle()}{/snippet}
  {#snippet actions()}
    <button
      class="quiet"
      aria-label="Settings"
      onclick={() => (location.hash = "#settings")}
    >
      ⚙
    </button>
  {/snippet}
</AppHeader>
<main>Board</main>
