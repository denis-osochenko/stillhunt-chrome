import { test as base } from "./fixtures";
import { FileAccessFake } from "./pages/file-access";

interface Fixtures {
  /** The fake file dialogs, permission and disk, installed before any page is opened. */
  files: FileAccessFake;
  /** URLs of every request to a Google host so far, from pages and the service worker. */
  googleRequests: string[];
}

const GOOGLE =
  /(^|\.)(google|googleapis|googleusercontent|gstatic|google-analytics)\.com$/;

export const test = base.extend<Fixtures>({
  files: async ({ context, serviceWorker }, use) => {
    await use(await FileAccessFake.install(context, serviceWorker));
  },
  googleRequests: async ({ context }, use) => {
    const urls: string[] = [];
    context.on("request", (r) => {
      if (GOOGLE.test(new URL(r.url()).hostname)) urls.push(r.url());
    });
    await use(urls);
  },
});

export const expect = test.expect;
