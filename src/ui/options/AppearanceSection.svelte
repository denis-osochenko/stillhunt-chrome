<script lang="ts">
  // board HLD §9.2: theme System / Light / Dark. System (no stored choice) follows the OS;
  // the choice is stored per browser and every extension page follows it.
  import { setScheme, storedScheme, type ColorScheme } from "../color-scheme";
  import Section from "../kit/Section.svelte";

  type Theme = ColorScheme | null;
  const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [
    { value: null, label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

  // System until the stored choice loads; a pick shows at once and setScheme stores it.
  let choice = $state<Theme>(null);
  void storedScheme().then((stored) => {
    choice = stored;
  });

  function pick(theme: Theme): void {
    choice = theme;
    void setScheme(theme);
  }
</script>

<Section title="Appearance" description="For this browser.">
  <div class="fields">
    <div class="field">
      <span class="flabel" id="theme-label">Theme</span>
      <div class="seg" role="radiogroup" aria-labelledby="theme-label">
        {#each THEMES as theme (theme.label)}
          <button
            type="button"
            role="radio"
            aria-checked={choice === theme.value}
            onclick={() => pick(theme.value)}
          >
            {theme.label}
          </button>
        {/each}
      </div>
    </div>
  </div>
</Section>

<style>
  /* The Board grid: Theme is as wide as the stale select above it. */
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sh-space-4) var(--sh-space-5);
  }
  @media (max-width: 719px) {
    .fields {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-2);
  }
  .flabel {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  /* One framed track; the choices sit inside it, evenly spaced, and the picked one is filled. */
  /* As tall as a select (border-box): the buttons fill what the padding leaves. */
  .seg {
    display: flex;
    height: var(--sh-control);
    gap: var(--sh-space-1);
    padding: var(--sh-space-1);
    border: 1px solid var(--sh-field-line);
    border-radius: var(--sh-radius);
    background: var(--sh-field);
  }
  /* Overrides the global button look (border, radius, side-by-side margin). */
  .seg button {
    flex: 1;
    margin: 0;
    min-height: 0;
    padding: 0 var(--sh-space-3);
    border: 0;
    border-radius: var(--sh-radius-sm);
    background: transparent;
    color: var(--sh-heading);
  }
  .seg button:hover:not([aria-checked="true"]) {
    background: var(--sh-hover);
  }
  .seg button[aria-checked="true"] {
    background: var(--sh-primary-bg);
    color: var(--sh-primary-text);
  }
</style>
