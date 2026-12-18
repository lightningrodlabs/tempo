import { describe, it, expect } from 'vitest'
import { get } from 'svelte/store'
import { Settings } from './settings'

function mem(init: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(init))
  return {
    m,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
  }
}

describe('Settings', () => {
  it('toggles a group and a person, and a new Settings on the same storage reads them', () => {
    const st = mem()
    const s = new Settings(st)
    s.toggleGroup('g1')
    s.togglePerson('p1')
    s.toggleGroup('g2')
    s.toggleGroup('g2')
    expect(get(s.hidden)).toEqual({ groups: ['g1'], people: ['p1'] })
    expect(get(new Settings(st).hidden)).toEqual({ groups: ['g1'], people: ['p1'] })
  })

  it('broken JSON gives the defaults', () => {
    const st = mem({
      'tempo.hidden': '{nope',
      'tempo.busy.g': '[1]',
      'tempo.homeGroup': '{',
    })
    const s = new Settings(st)
    expect(get(s.hidden)).toEqual({ groups: [], people: [] })
    expect(s.busy('g')).toEqual({ share: true, showGroup: false })
    expect(s.homeGroup(['a', 'b'])).toBe('a')
    st.m.set('tempo.hidden', '{"groups":"x","people":[1]}')
    expect(get(new Settings(st).hidden)).toEqual({ groups: [], people: [] })
  })

  it('busy defaults to share on and group name off, and setBusy counts a change', () => {
    const s = new Settings(mem())
    expect(s.busy('g')).toEqual({ share: true, showGroup: false })
    expect(get(s.busyChanged)).toBe(0)
    s.setBusy('g', { share: false, showGroup: true })
    expect(get(s.busyChanged)).toBe(1)
    expect(s.busy('g')).toEqual({ share: false, showGroup: true })
  })

  it('with the stored home group gone, the first id is the home group', () => {
    const s = new Settings(mem())
    s.setHomeGroup('b')
    expect(s.homeGroup(['a', 'b'])).toBe('b')
    expect(s.homeGroup(['a', 'c'])).toBe('a')
  })

  it('the salt stays the same across two instances', () => {
    const st = mem()
    const a = new Settings(st).salt()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(new Settings(st).salt()).toBe(a)
    expect(JSON.parse(st.m.get('tempo.busySalt')!)).toBe(a)
  })

  it('the salt stays the same when storage cannot be written', () => {
    const st = { getItem: () => null, setItem: () => { throw new Error('full') } }
    const s = new Settings(st)
    expect(s.salt()).toBe(s.salt())
  })
})
