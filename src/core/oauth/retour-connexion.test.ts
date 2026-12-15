import { describe, it, expect } from 'vitest'
import { retourApresConnexion } from './retour-connexion'

describe('retourApresConnexion', () => {
  it('ramène à l’écran de consentement, chemin et paramètres seuls', () => {
    expect(retourApresConnexion('https://takta.test/oauth/autoriser?client_id=a&state=b')).toBe(
      '/oauth/autoriser?client_id=a&state=b',
    )
  })

  it('ne fait sortir personne de l’outil', () => {
    expect(retourApresConnexion('https://pirate.example/oauth/autoriser?x=1')).toBe('/oauth/autoriser?x=1')
    expect(retourApresConnexion('//pirate.example/ailleurs')).toBe('/saisie')
  })

  it('garde la saisie pour tout le reste', () => {
    expect(retourApresConnexion(undefined)).toBe('/saisie')
    expect(retourApresConnexion('https://takta.test/admin')).toBe('/saisie')
  })
})
