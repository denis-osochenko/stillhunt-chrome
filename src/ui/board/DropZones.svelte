<!-- Stub: drag and drop fills this in (board HLD §7). -->
<script lang="ts">
  import type { Column } from "./model";

  interface Props {
    column: Column;
    ondrop(label: string): void;
  }
  let props: Props = $props();
  void (() => props);
</script>
