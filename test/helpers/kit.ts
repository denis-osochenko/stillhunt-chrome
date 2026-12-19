import { createRawSnippet } from "svelte";

export const snippet = (html: string) =>
  createRawSnippet<[]>(() => ({ render: () => html }));
