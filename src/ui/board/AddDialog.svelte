<!-- Stub: the add dialog fills this in (board HLD §7). -->
<script lang="ts">
  import type { BoardController } from "./controller.svelte";

  interface Props {
    ctl: BoardController;
    open: boolean;
    onclose(): void;
  }
  let props: Props = $props();
  void (() => props);
</script>
