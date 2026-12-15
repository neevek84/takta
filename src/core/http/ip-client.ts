/**
 * L'adresse IP du visiteur, pour les limiteurs d'essais.
 *
 * **Ordre de confiance.**
 *   1. `cf-connecting-ip` : posé par Cloudflare, qui écrase toute valeur
 *      envoyée par le client. C'est la seule adresse juste quand l'instance est
 *      publiée derrière Cloudflare puis un proxy local : la dernière entrée de
 *      `x-forwarded-for` y est celle d'un proxy, si bien que **tous** les
 *      visiteurs partageaient un même compteur.
 *   2. La dernière entrée de `x-forwarded-for` : celle qu'ajoute le proxy de
 *      confiance (les précédentes viennent du client et se falsifient).
 *   3. `x-real-ip`.
 *
 * Limite assumée : sur une instance joignable **sans** Cloudflare, un client
 * peut forger `cf-connecting-ip` et changer de compteur à chaque essai. Les
 * limites par compte (connexion) ou par lien (portail client) restent alors la
 * garde.
 *
 * Rend `null` quand rien n'est lisible : l'appelant saute la limite par IP
 * plutôt que de ranger tout le monde dans le même seau.
 *
 * Pur : l'appelant fournit la lecture des en-têtes.
 */
export function ipClient(lire: (nom: string) => string | null): string | null {
  const cloudflare = lire('cf-connecting-ip')?.trim()
  if (cloudflare !== undefined && cloudflare !== '') return cloudflare

  const derniere = lire('x-forwarded-for')?.split(',').pop()?.trim()
  if (derniere !== undefined && derniere !== '') return derniere

  const reelle = lire('x-real-ip')?.trim()
  return reelle !== undefined && reelle !== '' ? reelle : null
}
