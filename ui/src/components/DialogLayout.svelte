<script lang="ts">
  import '@shoelace-style/shoelace/dist/components/details/details.js';
</script>

<!-- The layout of the event dialog body, shared by the view and the form. Below 40rem the columns stack. -->
<div class="title-row"><slot name="title" /></div>

<div class="columns">
  <div class="grid">
    <div class="left">
      <section><slot name="when" /></section>
      <section class="details"><slot name="details" /></section>
    </div>
    <div class="right"><slot name="right" /></div>
  </div>
</div>

<sl-details class="more" summary="More">
  <div class="more-fields"><slot name="more" /></div>
</sl-details>

<style>
  .title-row {
    display: flex;
    gap: 12px;
    align-items: center;
    padding-right: 2.5rem;
    padding-bottom: 16px;
  }
  .columns {
    container-type: inline-size;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 24px;
  }
  .left,
  .right,
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .details {
    border-top: 1px solid var(--sl-color-neutral-200, #e3e3e8);
    padding-top: 12px;
  }
  /* A view with no location, description or tags. */
  .details:not(:has(*)) {
    display: none;
  }
  .right {
    gap: 16px;
    border-left: 1px solid var(--sl-color-neutral-200, #e3e3e8);
    padding-left: 24px;
  }
  @container (max-width: 40rem) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .right {
      border-left: none;
      padding-left: 0;
      border-top: 1px solid var(--sl-color-neutral-200, #e3e3e8);
      padding-top: 12px;
    }
  }
  .more {
    display: block;
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--sl-color-neutral-200, #e3e3e8);
  }
  .more::part(base) {
    border: none;
  }
  .more::part(header) {
    padding: 0;
  }
  .more::part(content) {
    padding: 12px 0 0;
  }
  .more-fields {
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: 14px;
  }
</style>
