// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DETAILS,
  detailsSnap,
  fakeWorker,
  offline,
  refusal,
} from "@@/test/helpers/my-details";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { clickButton } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import MyDetailsSection from "./MyDetailsSection.svelte";

/** Ends what each section keeps after the test: the window is shared with other files. */
const ends: Array<() => void> = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
  vi.restoreAllMocks();
});

function show(over: Parameters<typeof detailsSnap>[1] = {}) {
  const worker = fakeWorker();
  let push: (s: TrackerSnapshot) => void = () => {};
  const view = renderSection(
    MyDetailsSection as never,
    { snapshot: detailsSnap(DETAILS, over), rpc: worker.rpc },
    {
      snapshots: {
        read: vi.fn(async () => null),
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
    },
  );
  ends.push(() => {
    view.unmount();
    push(detailsSnap(DETAILS, { source: { id: "other", name: "Other" } }));
  });
  return { worker, ...view };
}
const field = (name: string) =>
  screen.getByRole("textbox", { name }) as HTMLInputElement;
const names = () =>
  screen
    .queryAllByRole("textbox", { name: "Name" })
    .map((e) => (e as HTMLInputElement).value);
const status = () => screen.getByRole("status").textContent;
const button = (name: string) => screen.getByRole("button", { name });
/** Types and moves the focus to `to`, as Tab or a click does. */
async function fill(input: HTMLInputElement, text: string, to: HTMLElement) {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
  to.focus();
}

describe("MyDetailsSection", () => {
  it("says what it is for and who can read it", () => {
    show();
    screen.getByRole("heading", { level: 2, name: "My details" });
    screen.getByText(
      "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    );
    screen.getByText(
      "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
    );
  });

  it("has a Name, a Value and a bin per detail, each with a name of its own", () => {
    const { container } = show();
    expect(names()).toEqual(["Full name", "Email", "GitHub"]);
    expect(field("Email value").value).toBe("ann@example.test");
    expect(field("GitHub value").placeholder).toBe("Not set");
    button("Remove GitHub");
    const heads = must(container.querySelector(".heads"));
    expect(heads.getAttribute("aria-hidden")).toBe("true");
    expect(heads.textContent).toMatch(/Name\s*Value/);
  });

  it("saves on leave, and on Enter but not one that ends a composition", async () => {
    const { worker } = show();
    await fill(field("GitHub value"), "gh/ann", field("Email value"));
    await until(() => expect(status()).toBe("GitHub saved."));
    const email = field("Email value");
    await fireEvent.input(email, { target: { value: "new" } });
    await fireEvent.keyDown(email, { key: "Enter", isComposing: true });
    expect(worker.changes).toHaveLength(1);
    await fireEvent.keyDown(email, { key: "Enter" });
    await until(() => expect(status()).toBe("Email saved."));
    expect(document.activeElement).toBe(email);
  });

  it("ties an error to its field", async () => {
    show();
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[2]);
    const row = must(name.closest("li"));
    const alert = within(row).getByRole("alert", { hidden: true });
    expect(alert.textContent).toBe("");
    await fill(name as HTMLInputElement, "", field("GitHub value"));
    await until(() =>
      expect(alert.textContent).toBe("Give this detail a name."),
    );
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe(alert.id);
    expect(field("GitHub value").hasAttribute("aria-invalid")).toBe(false);
  });

  it("Add a detail puts the cursor in the Name of a new row, which goes when left empty", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[3]);
    await until(() => expect(document.activeElement).toBe(name));
    field("Value");
    button("Remove");
    field("Value").focus();
    expect(names()).toHaveLength(4);
    button("Add a detail").focus();
    await until(() => expect(names()).toHaveLength(3));
  });

  it("a new row keeps its fields and the focus when it is saved", async () => {
    show();
    await clickButton("Add a detail");
    const name = must(
      await until(() =>
        must(screen.getAllByRole("textbox", { name: "Name" })[3]),
      ),
    ) as HTMLInputElement;
    const value = field("Value");
    await fill(name, "Site", value);
    await fireEvent.keyDown(value, { key: "Enter" });
    await until(() => expect(status()).toBe("Site saved."));
    expect(document.activeElement).toBe(value);
    expect(field("Site value")).toBe(value);
  });

  it("Remove moves the focus to Undo, and Undo back to the row", async () => {
    show();
    await clickButton("Remove Email");
    expect(names()).toEqual(["Full name", "GitHub"]);
    expect(status()).toBe("Email removed.");
    await until(() => expect(document.activeElement).toBe(button("Undo")));
    expect(screen.getByRole("status").contains(button("Undo"))).toBe(false);
    await clickButton("Undo");
    await until(() => expect(status()).toBe("Email put back."));
    await until(() =>
      expect((document.activeElement as HTMLInputElement).value).toBe("Email"),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("the window losing the focus keeps a new row", async () => {
    show();
    await clickButton("Add a detail");
    const name = await until(() =>
      must(screen.getAllByRole("textbox", { name: "Name" })[3]),
    );
    await until(() => expect(document.activeElement).toBe(name));
    // The browser sends these while the field stays the active element.
    await fireEvent.focusOut(name);
    expect(names()).toHaveLength(4);
    expect(screen.queryByText("Give this detail a name.")).toBeNull();
  });

  it("closing the page saves a new row, also from its bin button", async () => {
    const { worker } = show();
    await clickButton("Add a detail");
    const name = must(screen.getAllByRole("textbox", { name: "Name" }).at(-1));
    await fill(name as HTMLInputElement, "Site", button("Remove"));
    await fireEvent(window, new Event("pagehide"));
    expect(worker.changes).toEqual([{ kind: "add", name: "Site", value: "" }]);
  });

  it("a row that is on its way out takes no more text", async () => {
    const { worker } = show();
    worker.answers.push(offline());
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[2]);
    await fill(name as HTMLInputElement, "Git", button("Add a detail"));
    await fireEvent.click(button("Remove GitHub"));
    expect(screen.getByText("Removed once the name is saved.")).toBeTruthy();
    expect(field("GitHub value").readOnly).toBe(true);
  });

  it("an error waits for the click that caused it", async () => {
    show();
    const name = must(
      screen.getAllByRole("textbox", { name: "Name" })[0],
    ) as HTMLInputElement;
    name.focus();
    await fireEvent.input(name, { target: { value: "" } });
    await fireEvent.pointerDown(button("Add a detail"));
    button("Add a detail").focus();
    expect(screen.queryByText("Give this detail a name.")).toBeNull();
    await fireEvent.pointerUp(button("Add a detail"));
    await until(() => screen.getByText("Give this detail a name."));
  });
});

describe("MyDetailsSection on a view-only tracker", () => {
  it("shows the list as text without a control", () => {
    show({ readOnly: true });
    expect(
      screen.getAllByRole("columnheader").map((h) => h.textContent),
    ).toEqual(["Name", "Value"]);
    expect(screen.getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "Full name",
      "Ann Lee",
      "Email",
      "ann@example.test",
      "GitHub",
      "Not set",
    ]);
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("still tells why the last change was refused", async () => {
    const { worker, rerender } = show();
    worker.answers.push(refusal("ReadOnly", "View only."));
    const line = screen.getByRole("status");
    await fill(field("GitHub value"), "v", field("Email value"));
    await until(() => expect(status()).toBe("Could not save: View only."));
    await rerender({
      snapshot: detailsSnap(DETAILS, { readOnly: true }),
    } as never);
    expect(screen.getByRole("status")).toBe(line);
    expect(status()).toBe("Could not save: View only.");
    expect(screen.queryAllByRole("textbox")).toEqual([]);
  });
});
