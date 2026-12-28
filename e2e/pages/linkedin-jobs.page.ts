import { readFileSync } from "node:fs";
import path from "node:path";
import type { CDPSession, Locator, Page } from "@playwright/test";

/** The search results URL; the fixture's network rule serves a local copy and aborts everything else. */
export const SEARCH_URL = "https://www.linkedin.com/jobs/search-results/";

const DATE_MENU = path.resolve("test/fixtures/linkedin/date-menu.html");

/** One badge as the user sees it, read through the closed shadow root. */
export interface ChipInfo {
  kind: string;
  /** Left part text ("" when absent). */
  status: string;
  /** Right part text ("" when absent). */
  details: string;
  /** The visually hidden full sentence. */
  sentence: string;
  /** Both visual parts carry aria-hidden="true". */
  partsHidden: boolean;
  /** Computed background of the left part, e.g. "rgb(217, 240, 224)". */
  statusBackground: string;
  /** Rendered height of the chip in px. */
  height: number;
  /** Rendered width of the chip in px. */
  width: number;
  /** The last part is cut off and fades (data-clipped). */
  clipped: boolean;
  /** Tooltip on the visible face; "" when nothing is cut. */
  title: string;
}

interface CdpNode {
  nodeId: number;
  nodeName: string;
  attributes?: string[];
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
}

const attr = (n: CdpNode, name: string): string => {
  const a = n.attributes ?? [];
  const i = a.indexOf(name);
  return i >= 0 && i % 2 === 0 ? (a[i + 1] ?? "") : "";
};
const hasClass = (n: CdpNode, c: string): boolean =>
  attr(n, "class").split(/\s+/).includes(c);
const textOf = (n: CdpNode): string =>
  n.nodeName === "#text"
    ? ((n as CdpNode & { nodeValue?: string }).nodeValue ?? "")
    : (n.children ?? []).map(textOf).join("");
const hasClipped = (n: CdpNode): boolean =>
  (n.attributes ?? []).includes("data-clipped");
function descendants(n: CdpNode): CdpNode[] {
  const kids = [...(n.shadowRoots ?? []), ...(n.children ?? [])];
  return kids.flatMap((k) => [k, ...descendants(k)]);
}

/** The LinkedIn results page with the content script's decorations. */
export class LinkedInJobsPage {
  /** The isolated-world session, found on first use and reused. */
  private isolatedWorld?: Promise<{ cdp: CDPSession; contextId: number }>;

  constructor(
    private readonly page: Page,
    private readonly pageErrors: string[],
  ) {}

  /** Navigates to the search results URL, with an optional query string. */
  async goto(query = ""): Promise<void> {
    await this.page.goto(SEARCH_URL + query);
  }

  /** The query string of the search now open. */
  get search(): URLSearchParams {
    return new URL(this.page.url()).searchParams;
  }

  /** Puts LinkedIn's saved "Date posted" dropdown on the page, as opening the filter does. */
  async openDateFilter(): Promise<void> {
    await this.page.evaluate(
      (html) => {
        const saved = new DOMParser().parseFromString(html, "text/html");
        const popover = saved.querySelector("[popover]") as HTMLElement;
        document.body.append(popover);
        popover.showPopover();
      },
      readFileSync(DATE_MENU, "utf8"),
    );
  }

  /** The choices in the open date filter, top to bottom. */
  get dateChoices(): Locator {
    return this.page.locator("[popover] p");
  }

  /** Console and page errors collected since the page opened. */
  get errors(): string[] {
    return this.pageErrors;
  }

  /** The refresh button the content script injects. */
  get refreshButton(): Locator {
    return this.page.locator(".sh-refresh");
  }

  /** One host per status reason pill. */
  get reasons(): Locator {
    return this.page.locator(".sh-reason");
  }

  /** Cards LinkedIn renders dim (Viewed/Saved marks) that carry no tracker at all. */
  get strongDimmed(): Locator {
    return this.page.locator(".sh-dim-strong");
  }

  /** Every trace the content script leaves: chips, dim classes and the refresh button. */
  get decorations(): Locator {
    return this.page.locator(
      ".sh-reason, .sh-dim-strong, .sh-dim, .sh-refresh",
    );
  }

  /** Marks the live document, so a later check can tell the page was not reloaded. */
  async markDocument(): Promise<void> {
    await this.page.evaluate(() => {
      (window as unknown as { __shMark: boolean }).__shMark = true;
    });
  }

  /** True while the mark set by `markDocument` is still on the page. */
  async documentMarked(): Promise<boolean> {
    return this.page.evaluate(
      () => (window as unknown as { __shMark?: boolean }).__shMark === true,
    );
  }

  /** The tracker's own results container. */
  get container(): Locator {
    return this.page.locator(".sh-container");
  }

  /** Every badge, read with CDP, which sees into the closed shadow roots. */
  async chips(): Promise<ChipInfo[]> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.readChips();
      } catch (e) {
        // The page re-rendered a chip between the DOM snapshot and the style query.
        if (attempt >= 3) throw e;
      }
    }
  }

  private async readChips(): Promise<ChipInfo[]> {
    const cdp = await this.page.context().newCDPSession(this.page);
    try {
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root } = (await cdp.send("DOM.getDocument", {
        depth: -1,
        pierce: true,
      })) as { root: CdpNode };
      const out: ChipInfo[] = [];
      for (const chip of descendants(root).filter((n) => hasClass(n, "chip"))) {
        const parts = descendants(chip);
        const status = parts.find((n) => hasClass(n, "status"));
        const details = parts.find((n) => hasClass(n, "details"));
        const sentence = parts.find((n) => hasClass(n, "sr"));
        let statusBackground = "";
        if (status) {
          const { computedStyle } = (await cdp.send(
            "CSS.getComputedStyleForNode",
            { nodeId: status.nodeId },
          )) as { computedStyle: { name: string; value: string }[] };
          statusBackground =
            computedStyle.find((p) => p.name === "background-color")?.value ??
            "";
        }
        const face = parts.find((n) => hasClass(n, "face"));
        const { model } = (await cdp.send("DOM.getBoxModel", {
          nodeId: chip.nodeId,
        })) as { model: { width: number; height: number } };
        out.push({
          height: model.height,
          width: model.width,
          clipped: parts.some(hasClipped),
          title: face ? attr(face, "title") : "",
          kind: attr(chip, "data-kind"),
          status: status ? textOf(status) : "",
          details: details ? textOf(details) : "",
          sentence: sentence ? textOf(sentence) : "",
          partsHidden: [status, details].every(
            (n) => !n || attr(n, "aria-hidden") === "true",
          ),
          statusBackground,
        });
      }
      return out;
    } finally {
      await cdp.detach();
    }
  }

  /** Sets the width of the results list, so the cards (and their chips) get narrower or wider. */
  async setListWidth(px: number | null): Promise<void> {
    await this.container.evaluate((list, w) => {
      (list as HTMLElement).style.width = w === null ? "" : `${w}px`;
    }, px);
  }

  /**
   * Rebuilds LinkedIn's real chip surroundings: the chip's parent is `display: contents` inside a
   * grid whose column is sized by its content, so an item's minimum width can stretch the column.
   */
  async putChipsInAutoGrid(): Promise<void> {
    await this.page.evaluate(() => {
      for (const host of document.querySelectorAll(".sh-reason")) {
        const wrapper = document.createElement("div");
        wrapper.style.display = "contents";
        const grid = host.parentElement as HTMLElement;
        grid.style.display = "grid";
        grid.style.gridTemplateColumns = "auto";
        host.before(wrapper);
        wrapper.append(host);
      }
    });
  }

  /** For every chip host, in DOM order: its width and the width of the grid (card column) holding it. */
  async chipHostWidths(): Promise<{ host: number; card: number }[]> {
    return this.page.evaluate(() =>
      [...document.querySelectorAll(".sh-reason")].map((h) => {
        let card = h.parentElement as HTMLElement;
        while (getComputedStyle(card).display === "contents")
          card = card.parentElement as HTMLElement;
        return {
          host: h.getBoundingClientRect().width,
          card: card.getBoundingClientRect().width,
        };
      }),
    );
  }

  /** The CSS `order` of every card in the container, in DOM order. */
  async listOrders(): Promise<string[]> {
    return this.container.evaluate((list) =>
      [...list.children].map((c) => getComputedStyle(c).order),
    );
  }

  /** The page's visible text; pill text lives in closed shadow roots and never appears here. */
  async bodyText(): Promise<string> {
    return this.page.evaluate(() => document.body.innerText);
  }

  /** Reads a storage area from the isolated content-script world; the tracker storage must not answer there. */
  async isolatedStorageKeys(
    area: "local" | "sync",
  ): Promise<{ keys?: string[]; error?: string }> {
    const value = (await this.isolatedWorldEval(
      `chrome.storage.${area}.get(null).then(
        (v) => ({ keys: Object.keys(v) }),
        (e) => ({ error: String(e) }),
      )`,
    )) as { keys?: string[]; error?: string };
    return value;
  }

  /** Reads storage.session from the isolated world; the content script's page copy stays readable. */
  async isolatedSessionReadable(): Promise<string> {
    return (await this.isolatedWorldEval(
      `chrome.storage.session.get(null).then(() => "ok", (e) => String(e))`,
    )) as string;
  }

  /** `sh:page` as the content script's world reads it, as JSON ("{}" while absent). */
  async isolatedPageSnapshot(): Promise<string> {
    return (await this.isolatedWorldEval(
      `chrome.storage.session.get("sh:page").then((v) => JSON.stringify(v))`,
    )) as string;
  }

  private async isolatedWorldEval(expression: string): Promise<unknown> {
    this.isolatedWorld ??= this.findIsolatedWorld();
    const { cdp, contextId } = await this.isolatedWorld;
    const { result } = await cdp.send("Runtime.evaluate", {
      contextId,
      awaitPromise: true,
      returnByValue: true,
      expression,
    });
    return result.value;
  }

  private async findIsolatedWorld(): Promise<{
    cdp: CDPSession;
    contextId: number;
  }> {
    const cdp = await this.page.context().newCDPSession(this.page);
    const found = new Promise<number>((resolve) => {
      cdp.on("Runtime.executionContextCreated", ({ context: c }) => {
        if (
          c.auxData?.type === "isolated" &&
          c.origin.startsWith("chrome-extension://")
        )
          resolve(c.id);
      });
    });
    await cdp.send("Runtime.enable");
    return { cdp, contextId: await found };
  }
}
