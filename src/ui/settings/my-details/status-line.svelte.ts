/** The line under the list (my-details LLD §8.2). Refusals stay beside the outcome of a later action; a new action clears both. */
export function createStatusLine() {
  let refusals = $state<string[]>([]);
  let outcome = $state("");
  let actions = 0;
  let told = 0;
  /** The outcome says that a change waits: `seen` once the tracker's copy lists it. */
  let waits: "no" | "yes" | "seen" = "no";

  return {
    get text(): string {
      return [...refusals, outcome].filter((t) => t !== "").join(" ");
    },
    /** The user did something; returns its number. */
    begin(): number {
      refusals = [];
      outcome = "";
      return ++actions;
    },
    /** What an action did. It never replaces the text of a later one. */
    tell(action: number, text: string, waiting = false): void {
      if (action < told) return;
      waits = waiting ? "yes" : "no";
      told = action;
      outcome = text;
    },
    /** A new copy of the tracker, with or without changes that wait. */
    synced(waiting: boolean): void {
      if (waits === "yes" && waiting) waits = "seen";
      if (waits !== "seen" || waiting) return;
      waits = "no";
      outcome = "";
    },
    /** The action did not do what it said at once. */
    withdraw(action: number): void {
      if (action === told) outcome = "";
    },
    /** Something the user asked for was not saved. */
    refuse(text: string): void {
      if (text !== "" && !refusals.includes(text)) refusals.push(text);
    },
  };
}
