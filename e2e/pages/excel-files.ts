import type { BrowserContext, Worker } from "@playwright/test";
import { readXlsx } from "../../test/helpers/xlsx";

type Permission = "granted" | "prompt";
/** What the pages and the worker share about the pretended disk. */
interface Disk {
  /** The file the next dialog returns; null: the user closes it. */
  picked: string | null;
  permission: Permission;
  /** What the user answers when Chrome asks. */
  answer: "granted" | "denied";
  /** An error name every save fails with, "" for none. */
  failSave: string;
  /** How often Chrome asked, and the names proposed in the save dialog. */
  asked: number;
  proposed: string[];
}

const KEY = "e2e:disk";
const START: Disk = {
  picked: null,
  permission: "granted",
  answer: "granted",
  failSave: "",
  asked: 0,
  proposed: [],
};

/**
 * Runs in every extension page and in the worker: the file dialogs and the
 * permission calls of real handles answer from storage.session, so both sides
 * agree. The files live in the extension's private file system; reading and
 * writing them is Chrome's own code.
 */
function pretend({ key, start }: { key: string; start: Disk }): void {
  const g = globalThis as unknown as {
    chrome: {
      storage?: {
        session: {
          get(k: string): Promise<Record<string, Disk | undefined>>;
          set(v: Record<string, Disk>): Promise<void>;
        };
      };
    };
    FileSystemFileHandle: { prototype: Record<string, unknown> };
    e2ePretends?: boolean;
  } & Record<string, unknown>;
  if (!g.chrome?.storage || g.e2ePretends) return; // a web page
  g.e2ePretends = true;
  const session = g.chrome.storage.session;
  const read = async (): Promise<Disk> =>
    (await session.get(key))[key] ?? start;
  const patch = async (p: Partial<Disk>): Promise<void> =>
    session.set({ [key]: { ...(await read()), ...p } });

  const proto = g.FileSystemFileHandle.prototype;
  const createWritable = proto.createWritable as (
    this: unknown,
  ) => Promise<unknown>;
  proto.queryPermission = async () => (await read()).permission;
  proto.requestPermission = async () => {
    const d = await read();
    if (d.permission === "granted") return "granted";
    await patch({
      asked: d.asked + 1,
      permission: d.answer === "granted" ? "granted" : "prompt",
    });
    return d.answer;
  };
  proto.createWritable = async function (this: unknown) {
    const { failSave } = await read();
    if (failSave !== "") throw new DOMException("e2e", failSave);
    return createWritable.call(this);
  };

  const pick = async (): Promise<unknown> => {
    const { picked } = await read();
    if (picked === null) throw new DOMException("closed", "AbortError");
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle(picked, { create: true });
  };
  g.showOpenFilePicker = async () => [await pick()];
  g.showSaveFilePicker = async (o: { suggestedName: string }) => {
    await patch({ proposed: [...(await read()).proposed, o.suggestedName] });
    return pick();
  };
}

/** The user's disk and their answers to Chrome's dialogs. */
export class ExcelFiles {
  constructor(private readonly worker: Worker) {}

  /** Before any page of the test opens. */
  static async install(
    context: BrowserContext,
    worker: Worker,
  ): Promise<ExcelFiles> {
    const arg = { key: KEY, start: START };
    await context.addInitScript(pretend, arg);
    await worker.evaluate(pretend, arg);
    return new ExcelFiles(worker);
  }

  async set(p: Partial<Disk>): Promise<void> {
    await this.worker.evaluate(
      async ({ key, start, p }) => {
        const { session } = (
          globalThis as unknown as {
            chrome: {
              storage: {
                session: {
                  get(k: string): Promise<Record<string, object>>;
                  set(v: Record<string, object>): Promise<void>;
                };
              };
            };
          }
        ).chrome.storage;
        const now = (await session.get(key))[key] ?? start;
        await session.set({ [key]: { ...now, ...p } });
      },
      { key: KEY, start: START, p },
    );
  }

  async state(): Promise<Disk> {
    return this.worker.evaluate(
      async ({ key, start }) => {
        const c = (
          globalThis as unknown as {
            chrome: {
              storage: {
                session: { get(k: string): Promise<Record<string, Disk>> };
              };
            };
          }
        ).chrome;
        return (await c.storage.session.get(key))[key] ?? start;
      },
      { key: KEY, start: START },
    );
  }

  /** Another program (Excel) saves the file. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.worker.evaluate(
      async ({ name, data }) => {
        const root = await navigator.storage.getDirectory();
        const h = await root.getFileHandle(name, { create: true });
        const w = await h.createWritable();
        await w.write(Uint8Array.from(data));
        await w.close();
      },
      { name, data: [...bytes] },
    );
  }

  /** The file as it is now. A save landing between the two calls makes the read fail: read the new file then. */
  async bytes(name: string): Promise<Uint8Array> {
    const data = await this.worker.evaluate(async (n) => {
      const root = await navigator.storage.getDirectory();
      const h = await root.getFileHandle(n);
      for (let tries = 5; ; tries--)
        try {
          return [...new Uint8Array(await (await h.getFile()).arrayBuffer())];
        } catch (e) {
          if (tries === 0 || (e as Error).name !== "NotReadableError") throw e;
        }
    }, name);
    return Uint8Array.from(data);
  }

  async remove(name: string): Promise<void> {
    await this.worker.evaluate(async (n) => {
      await (await navigator.storage.getDirectory()).removeEntry(n);
    }, name);
  }

  /** The rows of the main tab, header first. */
  async rows(name: string): Promise<unknown[][]> {
    return (await readXlsx(await this.bytes(name))).tables.main;
  }
}
