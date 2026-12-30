/** The line under the list (my-details LLD §8.2). Refusals stay beside the outcome of a later action; a new action clears both. */
export function createStatusLine() {
  let refusals = $state<string[]>([]);
  let outcome = $state("");
  let actions = 0;
  let told = 0;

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
    tell(action: number, text: string): void {
      if (action < told) return;
      told = action;
      outcome = text;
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
