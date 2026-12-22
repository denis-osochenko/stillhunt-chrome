import { expect, it, vi } from "vitest";
import { linkedinAdapter } from "@@/test/helpers/linkedin";
import {
  dateLabels,
  dateMenuPage,
  RESULTS_URL,
} from "@@/test/helpers/date-menu";
import { must } from "@@/test/helpers/must";
import type { MutationLike } from "./observe";
import { startPage, type PageEnv } from "./page";

const EMPTY = { rows: [], loadedAt: 1, freshMinutes: 720, tones: {} };

/** A results page whose dropdown is not in the document until `open()`. */
function setup(over: Partial<PageEnv> = {}) {
  const document = dateMenuPage();
  const popover = must(document.querySelector("[popover]"));
  const host = must(popover.parentElement);
  popover.remove();
  let notify: (r: MutationLike[]) => void = () => {};
  const navigate = vi.fn();
  const env: PageEnv = {
    document,
    adapter: linkedinAdapter,
    MutationObserver: class {
      constructor(cb: (r: MutationLike[]) => void) {
        notify = cb;
      }
      observe() {}
      disconnect() {}
    },
    snapshot: async () => null,
    onSnapshot: () => () => {},
    load: async () => EMPTY,
    reload: () => {},
    openOptions: () => {},
    reportHealth: () => {},
    formatTime: () => "14:02",
    href: () => RESULTS_URL,
    navigate,
    ...over,
  };
  const open = () => {
    host.append(popover);
    notify([{ target: host, addedNodes: [popover] }]);
  };
  return { env, document, navigate, open };
}

it("fills the dropdown as soon as it opens, without waiting for the debounce", async () => {
  const { env, document, open } = setup();
  await startPage(env).ready;
  open();
  expect(dateLabels(document)).toContain("Past 2 days");
  expect(dateLabels(document)).toContain("Past 3 days");
});

it("a click goes to the new search", async () => {
  const { env, document, navigate, open } = setup();
  await startPage(env).ready;
  open();
  must(
    document.querySelector<HTMLElement>('input[aria-label="Past 2 days"]'),
  ).click();
  expect(navigate).toHaveBeenCalledWith(
    expect.stringContaining("f_TPR=r172800"),
  );
});

it("turning the site off with the dropdown open takes the choices out", async () => {
  const { env, document, open } = setup();
  const page = startPage(env);
  await page.ready;
  open();
  page.dispose();
  expect(dateLabels(document)).toHaveLength(3);
});

it("a page in another language is left alone", async () => {
  const { env, document, open } = setup();
  document.documentElement.setAttribute("lang", "fr");
  await startPage(env).ready;
  open();
  expect(dateLabels(document)).toHaveLength(3);
});

it("a site without a date filter works as before", async () => {
  const { env, document, open } = setup({
    adapter: { ...linkedinAdapter, dateMenu: undefined },
  });
  await startPage(env).ready;
  open();
  expect(dateLabels(document)).toHaveLength(3);
});
