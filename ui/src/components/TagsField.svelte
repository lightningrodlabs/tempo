<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/tag/tag.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import { addTags } from '../event/draft';

  export let tags: string[] = [];
  export let disabled = false;

  let text = '';

  function commit() {
    tags = addTags(tags, text);
    text = '';
  }

  function onInput(e: Event) {
    text = (e.target as HTMLInputElement).value;
    if (text.includes(',')) commit();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    }
  }

  function remove(tag: string) {
    tags = tags.filter((t) => t !== tag);
  }
</script>

<div class="tags">
  {#each tags as tag (tag)}
    <sl-tag size="small" removable={!disabled} on:sl-remove={() => remove(tag)}>{tag}</sl-tag>
  {/each}
  {#if !disabled}
    <sl-input class="add" size="small" placeholder="Add a tag" value={text} on:sl-input={onInput} on:keydown={onKey}></sl-input>
  {/if}
</div>

<style>
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .add {
    width: 9rem;
  }
</style>
