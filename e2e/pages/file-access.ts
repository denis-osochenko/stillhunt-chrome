import type { BrowserContext, Worker } from "@playwright/test";

/**
 * Stands in for the system's file dialogs and Chrome's file permission (Excel PRD §14.3). The files are real
 * handles in the extension origin's private file system (OPFS), so the product reads, writes and stores them as
 * it does a file on disk. The pages and the service worker share one state in `storage.local`.
 */
export interface DialogState {
  /** The file the next open dialog returns; null: the user closes it. */
  open: string | null;
  /** Whether the user closes the save dialog. */
  closeSave: boolean;
  /** The name the last save dialog proposed. */
  suggested: string | null;
  access: "granted" | "prompt";
  /** What the user answers when Chrome asks. */
  answer: "grant" | "refuse";
  /** How often access was asked for. */
  asked: number;
  /** How often anything asked Google for a token. */
  tokenRequests: number;
}

const KEY = "e2e:files";

const INITIAL: DialogState = {
  open: null,
  closeSave: false,
  suggested: null,
  access: "granted",
  answer: "grant",
  asked: 0,
  tokenRequests: 0,
};

/** Runs in every extension page before its scripts, and once in the service worker. */
function install({
  key,
  initial,
}: {
  key: string;
  initial: DialogState;
}): void {
  interface Handle {
    createWritable(): Promise<{ close(): Promise<void> }>;
  }
  const g = globalThis as unknown as {
    chrome?: {
      storage?: {
        local: {
          get(k: string): Promise<Record<string, unknown>>;
          set(items: Record<string, unknown>): Promise<void>;
        };
      };
      identity?: { getAuthToken: (...args: unknown[]) => unknown };
    };
    window?: unknown;
    showOpenFilePicker?: () => Promise<unknown[]>;
    showSaveFilePicker?: (o: { suggestedName: string }) => Promise<unknown>;
    FileSystemHandle: { prototype: object };
  };
  const storage = g.chrome?.storage?.local;
  if (!storage) return;
  const read = async (): Promise<DialogState> => ({
    ...initial,
    ...((await storage.get(key))[key] as Partial<DialogState> | undefined),
  });
  const write = async (change: Partial<DialogState>): Promise<void> =>
    storage.set({ [key]: { ...(await read()), ...change } });

  Object.assign(g.FileSystemHandle.prototype, {
    queryPermission: async () => (await read()).access,
    async requestPermission() {
      // Chrome only asks within a click; this is read before anything is awaited.
      const clicked = navigator.userActivation.isActive;
      const s = await read();
      if (!clicked) throw new DOMException("No user gesture", "SecurityError");
      const granted = s.answer === "grant";
      await write({
        asked: s.asked + 1,
        access: granted ? "granted" : "prompt",
      });
      return granted ? "granted" : "denied";
    },
  });

  const identity = g.chrome?.identity;
  if (identity) {
    const real = identity.getAuthToken.bind(identity);
    identity.getAuthToken = (...args: unknown[]) =>
      write({
        tokenRequests: 1,
      }).then(() => real(...args));
  }

  if (g.window === undefined) return; // the service worker has no dialogs
  const closed = () => new DOMException("The user closed it", "AbortError");
  const directory = () => navigator.storage.getDirectory();
  g.showOpenFilePicker = async () => {
    const { open } = await read();
    if (open === null) throw closed();
    return [await (await directory()).getFileHandle(open)];
  };
  g.showSaveFilePicker = async ({ suggestedName }) => {
    await write({ suggested: suggestedName });
    if ((await read()).closeSave) throw closed();
    const name = suggestedName.endsWith(".xlsx")
      ? suggestedName
      : `${suggestedName}.xlsx`;
    const handle = (await (
      await directory()
    ).getFileHandle(name, {
      create: true,
    })) as unknown as Handle;
    // The real dialog empties an existing file.
    await (await handle.createWritable()).close();
    return handle;
  };
}

/** The test's side of the fake dialogs, permission and disk. */
export class FileAccessFake {
  private constructor(private readonly worker: Worker) {}

  static async install(
    context: BrowserContext,
    worker: Worker,
  ): Promise<FileAccessFake> {
    const args = { key: KEY, initial: INITIAL };
    await context.addInitScript(install, args);
    await worker.evaluate(install, args);
    return new FileAccessFake(worker);
  }

  async state(): Promise<DialogState> {
    return this.worker.evaluate(
      async ({ key, initial }) => {
        const c = (
          globalThis as unknown as {
            chrome: {
              storage: {
                local: { get(k: string): Promise<Record<string, unknown>> };
              };
            };
          }
        ).chrome;
        return {
          ...initial,
          ...((await c.storage.local.get(key))[key] as object | undefined),
        };
      },
      { key: KEY, initial: INITIAL },
    );
  }

  private async change(change: Partial<DialogState>): Promise<void> {
    const next = { ...(await this.state()), ...change };
    await this.worker.evaluate(
      async ({ key, next }) => {
        const c = (
          globalThis as unknown as {
            chrome: {
              storage: {
                local: { set(i: Record<string, unknown>): Promise<void> };
              };
            };
          }
        ).chrome;
        await c.storage.local.set({ [key]: next });
      },
      { key: KEY, next },
    );
  }

  /** The user picks this file in the next open dialogs. */
  async pickOnOpen(name: string): Promise<void> {
    await this.change({ open: name });
  }
  /** The user closes the open and the save dialog. */
  async closeDialogs(): Promise<void> {
    await this.change({ open: null, closeSave: true });
  }
  /** The user saves under the proposed name again. */
  async saveNormally(): Promise<void> {
    await this.change({ closeSave: false });
  }
  /** Chrome withdraws access; `answer` is what the user will say when asked. */
  async withdraw(answer: DialogState["answer"] = "grant"): Promise<void> {
    await this.change({ access: "prompt", answer, asked: 0 });
  }
  async answerWith(answer: DialogState["answer"]): Promise<void> {
    await this.change({ answer });
  }

  /** Puts a file on the disk, replacing one of that name, as another program would. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.worker.evaluate(
      async ({ name, data }) => {
        const dir = await navigator.storage.getDirectory();
        const handle = (await dir.getFileHandle(name, {
          create: true,
        })) as unknown as {
          createWritable(): Promise<{
            write(d: Uint8Array): Promise<void>;
            close(): Promise<void>;
          }>;
        };
        const writer = await handle.createWritable();
        await writer.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
        await writer.close();
      },
      { name, data: Buffer.from(bytes).toString("base64") },
    );
  }

  /** The bytes of a file; null when there is none. */
  async read(name: string): Promise<Buffer | null> {
    const data = await this.worker.evaluate(async (name) => {
      const dir = await navigator.storage.getDirectory();
      // A save replaces the file: a read that meets one in progress is tried again.
      for (let attempt = 1; ; attempt++) {
        try {
          const file = await (await dir.getFileHandle(name)).getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          let text = "";
          for (const b of bytes) text += String.fromCharCode(b);
          return btoa(text);
        } catch (e) {
          const { name: kind } = e as Error;
          if (kind !== "NotFoundError" && kind !== "NotReadableError") throw e;
          if (attempt === 20)
            if (kind === "NotFoundError") return null;
            else throw e;
          await new Promise((r) => setTimeout(r, 25));
        }
      }
    }, name);
    return data === null ? null : Buffer.from(data, "base64");
  }

  /** Deletes a file, as a user moving it away would. */
  async remove(name: string): Promise<void> {
    await this.worker.evaluate(async (name) => {
      await (await navigator.storage.getDirectory()).removeEntry(name);
    }, name);
  }
}
