/**
 * Où revenir après la connexion.
 *
 * Par défaut la saisie, comme toujours. **Une seule exception** : l'écran de
 * consentement OAuth, où claude.ai envoie la personne et où elle doit revenir
 * une fois connectée, sans quoi le connecteur ne s'ouvre jamais. Le chemin
 * seul est gardé — jamais l'hôte : un `callbackUrl` forgé ne fait sortir de
 * l'outil personne.
 */
export const RETOUR_PAR_DEFAUT = '/saisie'

export function retourApresConnexion(callbackUrl: string | undefined | null): string {
  if (callbackUrl === undefined || callbackUrl === null || callbackUrl === '') return RETOUR_PAR_DEFAUT
  let u: URL
  try {
    u = new URL(callbackUrl, 'http://interne.invalid')
  } catch {
    return RETOUR_PAR_DEFAUT
  }
  if (u.pathname !== '/oauth/autoriser') return RETOUR_PAR_DEFAUT
  return `${u.pathname}${u.search}`
}
