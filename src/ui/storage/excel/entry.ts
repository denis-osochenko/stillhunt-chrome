/** The storage UI of an Excel tracker (extension points HLD §4.2). */
import { withCopyTime } from "../copy-note";
import type { StorageUi } from "../types";
import { allowText, notHereText, problemText } from "./problem-text";
import { words } from "./words";

export const excel: StorageUi = {
  words,
  // A page cannot open a file on the computer (excel PRD §8).
  link: { tracker: () => null, row: () => null },
  out: {
    wait: (s) => ({
      text: withCopyTime(words.unreachable, s.loadedAt),
      button: "Try again",
    }),
    signIn: () => ({
      text: "Sign in to see the latest copy and make changes.",
      button: "Sign in",
    }),
    allow: (s, asking) => ({ text: allowText(s, asking), button: "Allow" }),
    openHere: (s) => ({
      text: notHereText(s.source?.name ?? ""),
      button: "Set up tracker",
    }),
    setUpAgain: (s) => ({ text: problemText(s), button: "Set up again" }),
  },
  // A file has no account.
  signIn: async () => {},
  watched: true,
  asksAccess: true,
};
