<!-- add-page HLD §5: the popup header: mark, name, tracker, colour-scheme toggle and Settings. -->
<script lang="ts">
  import { PRODUCT_NAME } from "../../config";
  import Mark from "../Mark.svelte";
  import { currentScheme, setScheme, type ColorScheme } from "../color-scheme";

  let { tracker, onsettings }: { tracker: string; onsettings: () => void } =
    $props();

  let scheme = $state<ColorScheme>(currentScheme());
  const toggle = () => {
    scheme = scheme === "dark" ? "light" : "dark";
    void setScheme(scheme);
  };
</script>

<header>
  <Mark />
  <div class="names">
    <h1>{PRODUCT_NAME}</h1>
    {#if tracker !== ""}
      <span class="tracker">Adding to <span class="name">{tracker}</span></span>
    {/if}
  </div>
  <button
    type="button"
    class="pp-icon"
    aria-label={scheme === "dark" ? "Use light theme" : "Use dark theme"}
    onclick={toggle}
  >
    {#if scheme === "dark"}
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="4" />
        <path
          d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"
        />
      </svg>
    {:else}
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
      </svg>
    {/if}
  </button>
  <button
    type="button"
    class="pp-icon"
    aria-label="Settings"
    onclick={() => onsettings()}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="3" />
      <path
        d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"
      />
    </svg>
  </button>
</header>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--sh-line);
  }
  header :global(.sh-mark) {
    width: 22px;
    height: 22px;
  }
  .names {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--sh-heading);
  }
  .tracker {
    font-size: 12px;
    color: var(--sh-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    color: var(--sh-text);
  }
  header :global(.pp-icon + .pp-icon) {
    margin-left: -6px;
  }
</style>
