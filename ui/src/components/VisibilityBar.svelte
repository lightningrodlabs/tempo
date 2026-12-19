<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/dropdown/dropdown.js';
  import '@shoelace-style/shoelace/dist/components/menu/menu.js';
  import '@shoelace-style/shoelace/dist/components/menu-item/menu-item.js';
  import '@shoelace-style/shoelace/dist/components/menu-label/menu-label.js';
  import '@shoelace-style/shoelace/dist/components/divider/divider.js';
  import '@shoelace-style/shoelace/dist/components/button/button.js';
  import { encodeHashToBase64 } from '@holochain/client';
  import type { CalendarStore } from '../store/calendar-store';

  export let calendar: CalendarStore;

  const { settings, names } = calendar;
  const hidden = settings.hidden;
  const me = encodeHashToBase64(calendar.groups[0].client.myPubKey);
  const groups = calendar.groups.length > 1 ? calendar.groups : [];

  $: others = [...$names].filter(([key]) => key !== me).sort((a, b) => a[1].localeCompare(b[1]));
  $: people = others.length > 0 ? [[me, 'You'] as [string, string], ...others] : [];
  $: active =
    groups.some((g) => $hidden.groups.includes(g.meta.id)) ||
    people.some(([key]) => $hidden.people.includes(key));

  function onSelect(e: CustomEvent) {
    const value: string = e.detail.item.value;
    if (value.startsWith('g:')) settings.toggleGroup(value.slice(2));
    else if (value.startsWith('p:')) settings.togglePerson(value.slice(2));
  }
</script>

{#if groups.length > 0 || people.length > 0}
  <sl-dropdown stay-open-on-select>
    <sl-button slot="trigger" size="small" caret aria-label={active ? 'Filter, some hidden' : 'Filter'} title="Filter">
      <span class="icon" class:active>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path fill="currentColor" d="M1.5 2h13a.5.5 0 0 1 .39.81L10 8.92V13.5a.5.5 0 0 1-.28.45l-3 1.5A.5.5 0 0 1 6 15V8.92L1.11 2.81A.5.5 0 0 1 1.5 2z" />
        </svg>
      </span>
    </sl-button>
    <sl-menu on:sl-select={onSelect}>
      {#if groups.length > 0}
        <sl-menu-label>Groups</sl-menu-label>
        {#each groups as g (g.meta.id)}
          <sl-menu-item type="checkbox" checked={!$hidden.groups.includes(g.meta.id)} value="g:{g.meta.id}">
            <span slot="prefix" class="dot" style="--c:{g.meta.color}"></span>{g.meta.name}
          </sl-menu-item>
        {/each}
      {/if}
      {#if groups.length > 0 && people.length > 0}
        <sl-divider></sl-divider>
      {/if}
      {#if people.length > 0}
        <sl-menu-label>People</sl-menu-label>
        {#each people as [key, name] (key)}
          <sl-menu-item type="checkbox" checked={!$hidden.people.includes(key)} value="p:{key}">{name}</sl-menu-item>
        {/each}
      {/if}
    </sl-menu>
  </sl-dropdown>
{/if}

<style>
  .icon {
    position: relative;
    display: inline-flex;
    vertical-align: middle;
  }
  .icon.active::after {
    content: '';
    position: absolute;
    top: -3px;
    right: -4px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--sl-color-primary-600);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--c);
    margin-right: 4px;
  }
</style>
