/** The storage UI of a Google Sheets tracker (extension points HLD §4.2). */
import { withCopyTime } from "../copy-note";
import type { StorageUi } from "../types";
import { sheetUrlOf } from "./link";
import { words } from "./words";

const name = (s: { source: { name: string } | null }) => s.source?.name ?? "";

export const googleSheets: StorageUi = {
  words,
  link: {
    tracker: (s) => (s.source ? sheetUrlOf(s.source.id) : null),
    // board HLD §11: the plain sheet link without mainTabId or for a card not yet inserted (row 0).
    row: (s, row) => {
      if (!s.source) return null;
      const base = sheetUrlOf(s.source.id);
      return s.mainTabId === undefined || row < 1
        ? base
        : `${base}#gid=${s.mainTabId}&range=${row}:${row}`;
    },
  },
  out: {
    wait: (s) => ({
      text: withCopyTime(words.unreachable, s.loadedAt),
      button: "Try again",
    }),
    signIn: () => ({
      text: "Signed out of Google. Sign in to save changes and see the latest copy.",
      button: "Sign in",
    }),
    // The last three are for a storage on the computer; a sheet never asks for them.
    allow: (s) => ({
      text: `Allow access to “${name(s)}” to see the latest copy and make changes.`,
      button: "Allow",
    }),
    openHere: (s) => ({
      text: `Your tracker is “${name(s)}”. Open it on this computer.`,
      button: "Set up tracker",
    }),
    setUpAgain: (s) => ({
      text: withCopyTime(`Can't use “${name(s)}”.`, s.loadedAt),
      button: "Set up again",
    }),
  },
  // getToken(true) must be the click's first call to keep its user activation.
  signIn: async ({ auth, rpc }) => {
    await auth.getToken(true);
    await rpc("auth.changed", { signedIn: true });
  },
  watched: false,
  asksAccess: false,
};
