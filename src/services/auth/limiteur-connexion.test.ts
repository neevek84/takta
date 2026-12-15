import { beforeEach, describe, expect, it } from 'vitest'
import {
  connexionBloquee,
  ECHECS_MAX_PAR_COMPTE,
  ECHECS_MAX_PAR_IP,
  FENETRE_CONNEXION_MS,
  noterEchecConnexion,
  reinitialiserLimiteurConnexion,
} from './limiteur-connexion'

beforeEach(() => reinitialiserLimiteurConnexion())

describe('limiteur de connexion', () => {
  it('bloque un compte après trop d’échecs, quelle que soit la casse ou l’IP', () => {
    for (let i = 0; i < ECHECS_MAX_PAR_COMPTE; i++) {
      expect(connexionBloquee('moi@x.fr', `10.0.0.${i}`, 0)).toBe(false)
      noterEchecConnexion(i % 2 === 0 ? 'moi@x.fr' : 'MOI@x.fr', `10.0.0.${i}`, 0)
    }
    expect(connexionBloquee('moi@x.fr', '10.9.9.9', 0)).toBe(true)
    expect(connexionBloquee('autre@x.fr', '10.9.9.9', 0)).toBe(false)
  })

  it('bloque une IP qui balaie des adresses', () => {
    for (let i = 0; i < ECHECS_MAX_PAR_IP; i++) noterEchecConnexion(`a${i}@x.fr`, '1.2.3.4', 0)
    expect(connexionBloquee('neuf@x.fr', '1.2.3.4', 0)).toBe(true)
    expect(connexionBloquee('neuf@x.fr', '5.6.7.8', 0)).toBe(false)
  })

  it('rouvre à la fin de la fenêtre', () => {
    for (let i = 0; i < ECHECS_MAX_PAR_COMPTE; i++) noterEchecConnexion('moi@x.fr', null, 0)
    expect(connexionBloquee('moi@x.fr', null, FENETRE_CONNEXION_MS - 1)).toBe(true)
    expect(connexionBloquee('moi@x.fr', null, FENETRE_CONNEXION_MS)).toBe(false)
  })
})
