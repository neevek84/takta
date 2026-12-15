import { describe, expect, it } from 'vitest'
import { ipClient } from './ip-client'

const entetes = (h: Record<string, string>) => (nom: string) => h[nom] ?? null

describe('ipClient', () => {
  it('préfère cf-connecting-ip, que Cloudflare écrase', () => {
    expect(
      ipClient(entetes({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '203.0.113.7, 172.70.1.1' })),
    ).toBe('203.0.113.7')
  })

  it('retombe sur la dernière entrée de x-forwarded-for, puis x-real-ip', () => {
    expect(ipClient(entetes({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }))).toBe('10.0.0.1')
    expect(ipClient(entetes({ 'x-real-ip': ' 10.0.0.2 ' }))).toBe('10.0.0.2')
  })

  it('rend null quand rien n’est lisible', () => {
    expect(ipClient(entetes({}))).toBeNull()
    expect(ipClient(entetes({ 'cf-connecting-ip': ' ', 'x-forwarded-for': '' }))).toBeNull()
  })
})
