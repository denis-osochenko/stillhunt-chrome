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
      <!-- A cog (eight teeth), not rays: it must not read as the sun of the theme toggle. -->
      <path
        class="cog"
        d="M18.64 9.78 L18.82 10.43 L21.09 10.56 L21.09 13.44 L18.82 13.57 L18.64 14.22 L18.26 15.12 L17.94 15.71 L19.44 17.41 L17.41 19.44 L15.71 17.94 L15.12 18.26 L14.22 18.64 L13.57 18.82 L13.44 21.09 L10.56 21.09 L10.43 18.82 L9.78 18.64 L8.88 18.26 L8.29 17.94 L6.59 19.44 L4.56 17.41 L6.06 15.71 L5.74 15.12 L5.36 14.22 L5.18 13.57 L2.91 13.44 L2.91 10.56 L5.18 10.43 L5.36 9.78 L5.74 8.88 L6.06 8.29 L4.56 6.59 L6.59 4.56 L8.29 6.06 L8.88 5.74 L9.78 5.36 L10.43 5.18 L10.56 2.91 L13.44 2.91 L13.57 5.18 L14.22 5.36 L15.12 5.74 L15.71 6.06 L17.41 4.56 L19.44 6.59 L17.94 8.29 L18.26 8.88 Z"
      />
      <circle cx="12" cy="12" r="3" />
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
  /* As tall as the name and tracker lines beside it. */
  header :global(.sh-mark) {
    flex: none;
    width: 36px;
    height: 36px;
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
  .cog {
    stroke-linejoin: round;
  }
  header :global(.pp-icon + .pp-icon) {
    margin-left: -6px;
  }
</style>
