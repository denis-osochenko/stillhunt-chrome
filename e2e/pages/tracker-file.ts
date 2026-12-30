import { expect, type BrowserContext, type Worker } from "@playwright/test";
import { readTables, trackerXlsx } from "../../test/helpers/excel-backend";

type Tables = Awaited<ReturnType<typeof readTables>>;

/**
 * A real file for the extension, in the browser's private file system: its
 * handles have the standard methods, and pages and the worker share it. Only
 * the two file dialogs and Chrome's permission answers are replaced, because
 * no test can click them.
 */
export class TrackerDiskFile {
  constructor(
    private readonly context: BrowserContext,
    private readonly worker: Worker,
  ) {}

  /** Replaces the dialogs of every extension page opened from now on; `answer` is Chrome's reply to a permission question. */
  async install(): Promise<void> {
    await this.context.addInitScript(stubBrowser);
    await this.worker.evaluate(stubBrowser);
  }

  /** The file the dialogs return next; null closes them without a choice. */
  async choose(name: string | null): Promise<void> {
    await this.state({ choice: name });
  }
  /** Chrome withdraws access; `answer` is what the user says when asked again. */
  async withdraw(answer: "granted" | "denied"): Promise<void> {
    await this.state({ access: "prompt", answer, asked: 0 });
  }
  /** Once the pending question got its answer, the next one gets this. */
  async setAnswer(answer: "granted" | "denied"): Promise<void> {
    await expect.poll(() => this.asked()).toBeGreaterThan(0);
    await this.state({ answer });
  }
  /** How often Chrome was asked since access was withdrawn. */
  async asked(): Promise<number> {
    return this.worker.evaluate(async () => {
      const area = (globalThis as unknown as Chrome).chrome.storage.session;
      return Number((await area.get("e2e"))["e2e"]?.["asked"] ?? 0);
    });
  }

  private async state(patch: Record<string, unknown>): Promise<void> {
    await this.worker.evaluate(async (p) => {
      const area = (globalThis as unknown as Chrome).chrome.storage.session;
      const now = (await area.get("e2e"))["e2e"] ?? {};
      await area.set({ e2e: { ...now, ...p } });
    }, patch);
  }

  async bytes(name: string): Promise<Uint8Array> {
    const text = await this.worker.evaluate(async (n) => {
      const dir = await navigator.storage.getDirectory();
      const read = async () =>
        (await (await dir.getFileHandle(n)).getFile()).arrayBuffer();
      // While a save swaps in the new file, the old one can't be read or there is none.
      const data = new Uint8Array(
        await read().catch(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
          return read();
        }),
      );
      let s = "";
      for (const b of data) s += String.fromCharCode(b);
      return btoa(s);
    }, name);
    return new Uint8Array(Buffer.from(text, "base64"));
  }
  /** Writes the file as another program would. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.worker.evaluate(
      async ({ n, text }) => {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle(n, { create: true });
        const out = await handle.createWritable();
        await out.write(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
        await out.close();
      },
      { n: name, text: Buffer.from(bytes).toString("base64") },
    );
  }
  async remove(name: string): Promise<void> {
    await this.worker.evaluate(async (n) => {
      await (await navigator.storage.getDirectory()).removeEntry(n);
    }, name);
  }

  async tables(name: string): Promise<Tables> {
    return readTables(await this.bytes(name));
  }
  async writeTables(name: string, tables: Tables): Promise<void> {
    await this.write(name, await trackerXlsx(tables));
  }
  /** Column values of the job's row, by company; undefined when there is none. */
  async row(name: string, company: string): Promise<string[] | undefined> {
    const { main } = await this.tables(name);
    return main.find((r) => r[0] === company)?.map(String);
  }
}

interface Chrome {
  chrome: {
    storage: {
      session: {
        get(k: string): Promise<Record<string, Record<string, unknown>>>;
        set(v: Record<string, unknown>): Promise<void>;
      };
    };
  };
}

/** Runs inside the browser: it must not use anything outside itself. */
function stubBrowser(): void {
  const g = globalThis as unknown as {
    chrome?: {
      storage?: {
        session?: {
          get(k: string): Promise<Record<string, Record<string, unknown>>>;
          set(v: Record<string, unknown>): Promise<void>;
        };
      };
    };
    FileSystemFileHandle: { prototype: Record<string, unknown> };
    showSaveFilePicker: unknown;
    showOpenFilePicker: unknown;
  };
  const area = g.chrome?.storage?.session;
  if (area === undefined) return; // a job-site page
  const read = async () => (await area.get("e2e"))["e2e"] ?? {};
  const pick = async (create: boolean) => {
    const { choice } = await read();
    if (typeof choice !== "string")
      throw new DOMException("The user aborted a request.", "AbortError");
    const dir = await navigator.storage.getDirectory();
    return dir.getFileHandle(choice, { create });
  };
  g.showSaveFilePicker = async (o: { suggestedName?: string }) => {
    await area.set({
      e2e: { ...(await read()), suggested: o.suggestedName },
    });
    return pick(true);
  };
  g.showOpenFilePicker = async () => [await pick(false)];
  const proto = g.FileSystemFileHandle.prototype;
  proto["queryPermission"] = async () => (await read())["access"] ?? "granted";
  proto["requestPermission"] = async () => {
    const s = await read();
    const access = s["answer"] ?? "granted";
    const asked = Number(s["asked"] ?? 0) + 1;
    await area.set({
      e2e: { ...s, asked, ...(access === "granted" ? { access } : {}) },
    });
    return access;
  };
}
