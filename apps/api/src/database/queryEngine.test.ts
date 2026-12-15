import { describe, it, expect } from 'vitest'
import { parseFilters, parseSelect, parseOrder, splitTopLevel, parseRequest } from './queryEngine.js'

describe('splitTopLevel', () => {
  it('splits only on top-level commas', () => {
    expect(splitTopLevel('a,b(c,d),"e,f"')).toEqual(['a', 'b(c,d)', '"e,f"'])
  })
  it('rejects unbalanced input', () => {
    expect(() => splitTopLevel('a,(b')).toThrow()
  })
})

describe('parseFilters', () => {
  it('parses operators', () => {
    const f = parseFilters({ age: 'gte.18', name: 'ilike.*ann*', done: 'is.null', id: 'in.(1,2,"3,4")' })
    expect(f).toEqual([
      { kind: 'cond', column: 'age', operator: 'gte', value: '18', negate: false },
      { kind: 'cond', column: 'name', operator: 'ilike', value: '%ann%', negate: false },
      { kind: 'cond', column: 'done', operator: 'is', value: 'null', negate: false },
      { kind: 'cond', column: 'id', operator: 'in', value: ['1', '2', '3,4'], negate: false },
    ])
  })
  it('supports not. and keeps values containing dots', () => {
    const f = parseFilters({ email: 'not.eq.a.b@c.com' })
    expect(f[0]).toMatchObject({ operator: 'eq', value: 'a.b@c.com', negate: true })
  })
  it('parses nested logic trees', () => {
    const [f] = parseFilters({ or: '(a.eq.1,and(b.gt.2,c.is.null))' })
    expect(f).toMatchObject({
      kind: 'or',
      children: [
        { kind: 'cond', column: 'a', operator: 'eq', value: '1' },
        { kind: 'and', children: [{ column: 'b', operator: 'gt' }, { column: 'c', operator: 'is' }] },
      ],
    })
  })
  it('ignores reserved params', () => {
    expect(parseFilters({ select: '*', limit: '5', order: 'a', apikey: 'x' })).toEqual([])
  })
  it('rejects bad identifiers and operators', () => {
    expect(() => parseFilters({ 'a;drop': 'eq.1' })).toThrow()
    expect(() => parseFilters({ a: 'zz.1' })).toThrow()
    expect(() => parseFilters({ a: 'is.maybe' })).toThrow()
  })
})

describe('parseSelect', () => {
  it('parses columns, aliases, casts and embeds', () => {
    expect(parseSelect('id,full:name,price::text,author:users!author_id(id,name),comments(*)')).toEqual([
      { kind: 'column', column: 'id', alias: undefined, cast: undefined },
      { kind: 'column', column: 'name', alias: 'full', cast: undefined },
      { kind: 'column', column: 'price', alias: undefined, cast: 'text' },
      { kind: 'embed', alias: 'author', relation: 'users', hint: 'author_id', children: [
        { kind: 'column', column: 'id', alias: undefined, cast: undefined },
        { kind: 'column', column: 'name', alias: undefined, cast: undefined },
      ] },
      { kind: 'embed', alias: 'comments', relation: 'comments', hint: undefined, children: [{ kind: 'star' }] },
    ])
  })
  it('rejects injection attempts', () => {
    expect(() => parseSelect('id; drop table x')).toThrow()
    expect(() => parseSelect('id::text);--')).toThrow()
  })
})

describe('parseOrder / parseRequest', () => {
  it('parses order modifiers', () => {
    expect(parseOrder('a.desc.nullslast,b')).toEqual([
      { column: 'a', ascending: false, nullsFirst: false },
      { column: 'b', ascending: true, nullsFirst: undefined },
    ])
  })
  it('caps limit', () => {
    expect(parseRequest({ limit: '5000' }, { maxLimit: 1000 }).limit).toBe(1000)
    expect(() => parseRequest({ limit: '-1' })).toThrow()
  })
})
