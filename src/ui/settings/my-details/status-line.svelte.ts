/** The line under the list (my-details LLD §8.2). Refusals stay beside the outcome of a later action; a new action clears both. */
export function createStatusLine() {
  let refusals = $state<string[]>([]);
  let outcome = $state("");
  let actions = 0;
  let told = 0;
  /** The outcome says that a change waits. */
  let waits = false;
  /** The last copy of the tracker had changes that wait. */
  let listed = false;

  return {
    get text(): string {
      return [...refusals, outcome].filter((t) => t !== "").join(" ");
    },
    /** It says that something was not saved. */
    get refused(): boolean {
      return refusals.length > 0;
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
      waits = waiting;
      told = action;
      outcome = text;
    },
    /** A new copy of the tracker. Nothing waits any more when it has no waiting change and the one before had. */
    synced(waiting: boolean): void {
      if (waits && listed && !waiting) {
        waits = false;
        outcome = "";
      }
      listed = waiting;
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
