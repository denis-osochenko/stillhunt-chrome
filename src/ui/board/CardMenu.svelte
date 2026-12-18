<!-- Stub: the card menu fills this in (board HLD §7). -->
<script lang="ts">
  import type { BoardController } from "./controller.svelte";
  import type { Card } from "./model";

  interface Props {
    card: Card;
    ctl: BoardController;
    onclose(): void;
  }
  let props: Props = $props();
  void (() => props);
</script>
