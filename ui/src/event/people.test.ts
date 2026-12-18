import { describe, expect, it } from 'vitest';
import { addChoices, countsText, everyoneSummary, peopleRows, type Person } from './people';

const anna: Person = { key: 'kA', name: 'Anna' };
const bob: Person = { key: 'kB', name: 'Bob' };
const org: Person = { key: 'kO', name: 'Olga' };

describe('peopleRows', () => {
  it('the organizer is first and cannot be removed', () => {
    const rows = peopleRows({
      organizer: 'kO', me: 'kA', people: ['kA', 'kO', 'kX'], external: [], members: [anna, org], editable: true,
      statusOf: (k) => (k === 'kA' ? 'accepted' : undefined),
    });
    expect(rows).toEqual([
      { kind: 'member', key: 'kO', name: 'Olga', status: 'organizer', me: false, removable: false },
      { kind: 'member', key: 'kA', name: 'Anna', status: 'accepted', me: true, removable: true },
      { kind: 'member', key: 'kX', name: 'Unknown', status: undefined, me: false, removable: true },
    ]);
  });

  it('outside people come last and are marked removable in a form', () => {
    const external = [{ name: 'Ann', contact: 'ann@example.com' }];
    const form = peopleRows({ organizer: 'kO', me: 'kO', people: ['kB'], external, members: [bob, org], editable: true });
    expect(form[0]).toEqual({ kind: 'member', key: 'kO', name: 'Olga', status: 'organizer', me: true, removable: false });
    expect(form[1]).toEqual({ kind: 'member', key: 'kB', name: 'Bob', me: false, removable: true });
    expect(form[2]).toEqual({ kind: 'outside', index: 0, name: 'Ann', contact: 'ann@example.com', removable: true });
    const view = peopleRows({ organizer: 'kO', me: 'kO', people: ['kB'], external, members: [bob, org], editable: false });
    expect(view.every((r) => !r.removable)).toBe(true);
  });
});

describe('addChoices', () => {
  it("a query that is part of a member's name offers the member first and the outside person last", () => {
    expect(addChoices('an', [bob, anna], [], false)).toEqual([
      { kind: 'member', key: 'kA', name: 'Anna' },
      { kind: 'outside', name: 'an', contact: '' },
    ]);
  });

  it('an empty query offers everyone first', () => {
    expect(addChoices('', [anna], [], false)[0]).toEqual({ kind: 'everyone' });
  });

  it('a typed name puts the member before the everyone choice, which only a prefix of "everyone" offers', () => {
    const eve: Person = { key: 'kE', name: 'Eve' };
    const robert: Person = { key: 'kR', name: 'Robert' };
    expect(addChoices('eve', [eve, robert], [], false).slice(0, 2)).toEqual([
      { kind: 'member', key: 'kE', name: 'Eve' },
      { kind: 'everyone' },
    ]);
    expect(addChoices('ro', [eve, robert], [], false)).toEqual([
      { kind: 'member', key: 'kR', name: 'Robert' },
      { kind: 'outside', name: 'ro', contact: '' },
    ]);
    expect(addChoices('', [eve, robert], [], false)[0]).toEqual({ kind: 'everyone' });
    for (const q of ['the', 'on', 'group']) {
      expect(addChoices(q, [eve], [], false)).not.toContainEqual({ kind: 'everyone' });
    }
  });

  it('with everyone invited only an outside person is offered', () => {
    expect(addChoices('Ann <ann@example.com>', [anna], [], true)).toEqual([
      { kind: 'outside', name: 'Ann', contact: 'ann@example.com' },
    ]);
    expect(addChoices('an', [anna], [], true)).toEqual([{ kind: 'outside', name: 'an', contact: '' }]);
    expect(addChoices('', [anna], [], true)).toEqual([]);
  });

  it('offers no chosen member and no outside person whose name equals a member', () => {
    expect(addChoices('anna', [anna, bob], ['kB'], false)).toEqual([{ kind: 'member', key: 'kA', name: 'Anna' }]);
    expect(addChoices('bo', [anna, bob], ['kB'], false)).toEqual([{ kind: 'outside', name: 'bo', contact: '' }]);
    expect(addChoices('every', [anna], [], false)[0]).toEqual({ kind: 'everyone' });
  });
});

describe('countsText', () => {
  it('countsText leaves out zeros', () => {
    expect(countsText([undefined, undefined])).toBe('2 no answer');
    expect(countsText(['accepted', 'declined', undefined])).toBe('1 yes · 1 no · 1 no answer');
  });
});

describe('everyoneSummary', () => {
  it('counts the invitees without the organizer', () => {
    const rows = peopleRows({
      organizer: 'kO', me: 'kO', people: ['kO', 'kA', 'kB'], external: [], members: [anna, bob, org], editable: false,
      statusOf: () => undefined,
    });
    expect(everyoneSummary(rows)).toEqual({ n: 2, counts: '2 no answer' });
  });

  it('n is the sum of the answer counts', () => {
    const rows = peopleRows({
      organizer: 'kO', me: 'kO', people: ['kA', 'kB'], external: [], members: [anna, bob, org], editable: false,
      statusOf: (k) => (k === 'kA' ? 'accepted' : undefined),
    });
    expect(everyoneSummary(rows)).toEqual({ n: 2, counts: '1 yes · 1 no answer' });
  });
});
