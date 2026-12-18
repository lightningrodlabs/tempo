<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/tag/tag.js';
  import '@shoelace-style/shoelace/dist/components/input/input.js';
  import { addTags } from '../event/draft';

  export let tags: string[] = [];
  export let disabled = false;

  let text = '';

  /** Adds the typed tags and empties the input element itself, since `text` may not change. */
  function commit(input: HTMLInputElement) {
    tags = addTags(tags, input.value);
    text = '';
    input.value = '';
  }

  function onInput(e: Event) {
    const input = e.target as HTMLInputElement;
    text = input.value;
    if (text.includes(',')) commit(input);
  }

  /** Enter adds the tag. Attached from script, as a Shoelace input has no role for a keydown in markup. */
  function enterAdds(node: Element) {
    const onKey = (e: Event) => {
      if ((e as KeyboardEvent).key !== 'Enter') return;
      e.preventDefault();
      commit(node as HTMLInputElement);
    };
    node.addEventListener('keydown', onKey);
    return { destroy: () => node.removeEventListener('keydown', onKey) };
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
    <sl-input class="add" size="small" placeholder="Add a tag" value={text} on:sl-input={onInput} use:enterAdds></sl-input>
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
