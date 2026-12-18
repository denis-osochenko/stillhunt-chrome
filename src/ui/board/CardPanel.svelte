<!-- Stub: the card panel fills this in (board HLD §7). -->
<script lang="ts">
  import type { BoardController } from "./controller.svelte";

  let props: { ctl: BoardController } = $props();
  void (() => props);
</script>
