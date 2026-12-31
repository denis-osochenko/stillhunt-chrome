<!-- Set-up starts here: where the tracker lives (excel PRD §4.1, §6). Nothing is created and Google is not asked. -->
<script lang="ts">
  import { BACKEND_TYPES } from "@/backends/types";
  import ChoiceCard from "@/ui/kit/ChoiceCard.svelte";
  import { focusOnMount } from "@/ui/storage/focus";
  import { SETUP_PARTS } from "@/ui/storage/setup";
  import type { Onboarding } from "../controller.svelte";

  let { ctl }: { ctl: Onboarding } = $props();

  const cards = BACKEND_TYPES.map((type) => ({
    type,
    ...SETUP_PARTS[type].card,
  })).sort((a, b) => a.order - b.order);
  const supported = $derived(cards.map((c) => ctl.flowOf(c.type).supported));
  const recommended = $derived(supported.indexOf(true));
</script>

<h2 tabindex="-1" {@attach focusOnMount}>{ctl.heading}</h2>
<p class="lead">
  Either way it's yours: a normal spreadsheet you can open, edit and keep.
</p>
{#if ctl.switchingFrom}
  <p>
    Your current tracker stays where it is. To bring its jobs along, open a copy
    of it as an existing tracker.
  </p>
  {#each cards as { type, move } (type)}
    {#if move}
      <details>
        <summary>{move.summary}</summary>
        <p>{move.text}</p>
      </details>
    {/if}
  {/each}
{/if}
<div class="choices">
  {#each cards as card, i (card.type)}
    <ChoiceCard
      id={card.id}
      title={card.title}
      tag={i === recommended ? "Recommended" : undefined}
      disabled={!supported[i]}
      onclick={() => ctl.choose(card.type)}
    >
      {#each supported[i] ? card.lines : [card.unsupported] as line (line)}
        <span>{line}</span>
        <!-- A space between the lines in the card's accessible description. -->
        <!-- eslint-disable-next-line svelte/no-useless-mustaches -->
        {" "}
      {/each}
    </ChoiceCard>
  {/each}
</div>
<p class="muted">You can switch later in Settings.</p>
{#if ctl.canCancel}
  <div>
    <button type="button" class="link" onclick={ctl.cancel}>Cancel</button>
  </div>
{/if}
