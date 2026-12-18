<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';
  import '@shoelace-style/shoelace/dist/components/menu/menu.js';
  import '@shoelace-style/shoelace/dist/components/menu-item/menu-item.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import { encodeHashToBase64 } from '@holochain/client';
  import type { CalendarStore } from '../store/calendar-store';

  export let calendar: CalendarStore;

  const { settings, names } = calendar;
  const hidden = settings.hidden;
  const me = encodeHashToBase64(calendar.groups[0].client.myPubKey);

  $: people = [...$names].filter(([key]) => key !== me).sort((a, b) => a[1].localeCompare(b[1]));
</script>

<div class="bar">
  {#if calendar.groups.length > 1}
    {#each calendar.groups as g}
      {@const off = $hidden.groups.includes(g.meta.id)}
      <button class="chip" type="button" aria-pressed={!off} on:click={() => settings.toggleGroup(g.meta.id)}>
        <span class="dot" class:off style="--c:{g.meta.color}"></span>{g.meta.name}
      </button>
    {/each}
  {/if}
  {#if people.length > 0}
    <sl-dropdown>
      <sl-button slot="trigger" size="small" caret>People</sl-button>
      <sl-menu>
        {#each people as [key, name] (key)}
          <sl-menu-item type="checkbox" checked={!$hidden.people.includes(key)} on:click={() => settings.togglePerson(key)}>{name}</sl-menu-item>
        {/each}
      </sl-menu>
    </sl-dropdown>
  {/if}
</div>

<style>
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    background: none;
    border: none;
    padding: 2px 4px;
    cursor: pointer;
    color: inherit;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--c);
    border: 2px solid var(--c);
    box-sizing: border-box;
  }
  .dot.off {
    background: transparent;
  }
</style>
