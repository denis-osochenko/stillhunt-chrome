import { vi } from "vitest";
import type { FileServices } from "@/ui/shared/file-access";
import { askAccess } from "@/platform/file-dialogs";
import { FakeHandles } from "../fakes/excel/handles";

/** File services over in-memory handles; both dialogs are closed by default. */
export function fakeFileServices(
  over: Partial<FileServices> = {},
): FileServices & { handles: FakeHandles } {
  return {
    available: () => true,
    pickNew: vi.fn(async () => null),
    pickExisting: vi.fn(async () => null),
    ask: vi.fn(askAccess),
    handles: new FakeHandles(),
    ...over,
  } as FileServices & { handles: FakeHandles };
}
