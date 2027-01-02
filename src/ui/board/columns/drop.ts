/** board HLD §7 Drag: what a drop on a zone of a column does. */
import { labelTone, type Column } from "../model";
import type { BoardController } from "../state/controller.svelte";

export function dropsOn(ctl: BoardController, column: Column) {
  /** Ends the drag; the key of the dropped card. */
  const take = () => {
    const key = ctl.drag?.key;
    ctl.drag = null;
    return key;
  };
  return {
    toneOf: (label: string) =>
      ctl.schema ? labelTone(ctl.schema, label) : null,
    ondrop(label: string) {
      const key = take();
      if (key !== undefined) void ctl.move(key, label);
    },
    onnew() {
      const key = take();
      if (key !== undefined) ctl.startNaming(key, column.name);
    },
  };
}
