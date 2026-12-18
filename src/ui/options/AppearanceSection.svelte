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
</Section>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--sh-space-1);
    max-width: 300px;
  }
  .flabel {
    font-size: var(--sh-text-xs);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-label);
  }
  .seg {
    display: flex;
    border: 1px solid var(--sh-field-line);
    border-radius: var(--sh-radius);
    overflow: hidden;
  }
  .seg button {
    flex: 1;
    padding: var(--sh-space-2) var(--sh-space-3);
    border: 0;
    background: var(--sh-field);
    font: inherit;
    font-size: var(--sh-text-sm);
    font-weight: var(--sh-weight-semibold);
    color: var(--sh-heading);
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--sh-field-line);
  }
  .seg button[aria-checked="true"] {
    background: var(--sh-primary-bg);
    color: var(--sh-primary-text);
  }
</style>
