import type { Plugin } from "vite";

const CONTAINER = "GTM-PMDP9TXX";

/** Adds the Google tag (Google Analytics) to the head of every website page. */
export function googleTag(): Plugin {
  return {
    name: "google-tag",
    transformIndexHtml: () => [
      {
        tag: "script",
        attrs: {
          async: true,
          src: `https://www.googletagmanager.com/gtm.js?id=${CONTAINER}`,
        },
        injectTo: "head",
      },
      {
        tag: "script",
        children: `
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
`,
        injectTo: "head",
      },
    ],
  };
}
