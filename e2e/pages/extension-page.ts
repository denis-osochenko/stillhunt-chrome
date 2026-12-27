import type { Locator, Page } from "@playwright/test";

/** Base for pages the extension serves itself (options, onboarding): opened by URL, never by a toolbar click. */
export class ExtensionPage {
  constructor(
    protected readonly page: Page,
    protected readonly extensionId: string,
  ) {}

  /** Opens an extension page by path, e.g. `options.html?onboarding=1`. */
  async open(path: string): Promise<void> {
    await this.page.goto(`chrome-extension://${this.extensionId}/${path}`);
  }

  /** Makes this the active tab. */
  async toFront(): Promise<void> {
    await this.page.bringToFront();
  }

  /** A button by its name on screen. */
  button(name: string | RegExp): Locator {
    return this.page.getByRole("button", {
      name,
      exact: typeof name === "string",
    });
  }

  /** Text anywhere on the page. */
  text(text: string | RegExp): Locator {
    return this.page.getByText(text);
  }

  /** The page's first h2; onboarding steps announce their heading. */
  get heading(): Locator {
    return this.page.locator("h2").first();
  }

  /** A design token's colour as the browser resolves it (`rgb(...)`), for comparing with computed styles. */
  async tokenColour(token: string): Promise<string> {
    return this.page.evaluate((name) => {
      const probe = document.createElement("div");
      probe.style.color = `var(${name})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, token);
  }

  /**
   * A control's border width, border colour and background once its hover/focus transition has
   * ended, so a check never sees a half-faded colour.
   */
  async paint(
    control: Locator,
  ): Promise<{ width: string; border: string; background: string }> {
    return control.evaluate(async (el) => {
      // Two frames let the style change start its transition; then wait for it to finish.
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      await Promise.all(el.getAnimations().map((a) => a.finished));
      const s = getComputedStyle(el);
      return {
        width: s.borderTopWidth,
        border: s.borderTopColor,
        background: s.backgroundColor,
      };
    });
  }

  /** A design token's length in pixels, as the browser resolves it. */
  async tokenLength(token: string): Promise<number> {
    return this.page.evaluate((name) => {
      const probe = document.createElement("div");
      probe.style.height = `var(${name})`;
      document.body.append(probe);
      const px = probe.getBoundingClientRect().height;
      probe.remove();
      return px;
    }, token);
  }

  /** Moves keyboard focus to a control with Tab, so `:focus-visible` applies as for a keyboard user. */
  async tabTo(control: Locator): Promise<void> {
    for (let i = 0; i < 30; i++) {
      await this.page.keyboard.press("Tab");
      const focused = await control.evaluate(
        (el) => el === document.activeElement,
      );
      if (focused) return;
    }
    throw new Error("Tab never reached the control");
  }

  /** Height, left edge and box styles of a control, to compare before and after a state change. */
  async boxStyle(control: Locator): Promise<{
    left: number;
    height: number;
    padding: string;
    border: string;
    font: string;
  }> {
    return control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        left: r.left,
        height: r.height,
        padding: `${s.paddingTop} ${s.paddingRight} ${s.paddingBottom} ${s.paddingLeft}`,
        border: s.borderTopWidth,
        font: `${s.fontSize} ${s.fontWeight}`,
      };
    });
  }

  /** Height of a control's box. */
  async heightOf(control: Locator): Promise<number> {
    return control.evaluate((el) => el.getBoundingClientRect().height);
  }

  /** Computed opacity of a control. */
  async opacityOf(control: Locator): Promise<string> {
    return control.evaluate((el) => getComputedStyle(el).opacity);
  }

  /** Computed outline style of the heading; a script-focused heading must not draw a ring. */
  async headingOutline(): Promise<string> {
    return this.heading.evaluate((h) => getComputedStyle(h).outlineStyle);
  }

  /**
   * Measures freshly created empty alert/status live regions: they stay in the page
   * while empty so their text is announced when it appears, but must take no space
   * and draw no border.
   */
  async measureLiveRegions(): Promise<
    { role: string; height: number; border: string }[]
  > {
    return this.page.evaluate(() =>
      ["alert", "status"].map((role) => {
        const p = document.createElement("p");
        p.setAttribute("role", role);
        document.querySelector("main")?.append(p);
        const s = getComputedStyle(p);
        return {
          role,
          height: p.getBoundingClientRect().height,
          border: s.borderLeftWidth,
        };
      }),
    );
  }
}
