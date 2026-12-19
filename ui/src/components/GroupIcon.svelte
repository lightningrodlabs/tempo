<script lang="ts">
  import type { GroupMeta } from '../store/group-store';

  export let meta: GroupMeta;
</script>

{#if meta.icon}
  <img class="icon" src={meta.icon} alt="" style="--c:{meta.color}" />
{:else}
  <span class="dot" style="--c:{meta.color}"></span>
{/if}

<style>
  .icon {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    object-fit: cover;
    box-shadow: 0 0 0 2px var(--c);
    vertical-align: middle;
  }
  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin: 0 5px;
    border-radius: 50%;
    background: var(--c);
    vertical-align: middle;
  }
</style>
