/**
 * Limitation des échecs de connexion par mot de passe, en mémoire.
 *
 * L'écran de connexion est exposé sur Internet. Argon2 ralentit chaque essai,
 * il ne les compte pas : sans plafond, une liste de mots de passe se déroule
 * jusqu'au bout. Deux compteurs, sur une fenêtre de quinze minutes :
 *
 *   - **par compte** (l'adresse saisie) : protège une adresse visée depuis
 *     plusieurs machines ;
 *   - **par IP** : empêche une même machine de balayer des adresses.
 *
 * Seuls les **échecs** comptent : une personne qui se connecte du premier coup
 * ne consomme rien. Le prix assumé : un tiers peut bloquer un compte pendant
 * quinze minutes en échouant exprès. Le parcours « mot de passe oublié » et la
 * connexion Google restent ouverts pendant ce temps.
 *
 * En mémoire, comme le limiteur du portail client : l'application est
 * mono-instance, et un redémarrage remet les compteurs à zéro.
 */
export const FENETRE_CONNEXION_MS = 15 * 60_000
export const ECHECS_MAX_PAR_COMPTE = 10
export const ECHECS_MAX_PAR_IP = 30

const SEUIL_BALAYAGE = 1000

const compteurs = new Map<string, { debut: number; n: number }>()

function cles(email: string, ip: string | null): Array<{ cle: string; max: number }> {
  const out = [{ cle: `compte:${email.trim().toLowerCase()}`, max: ECHECS_MAX_PAR_COMPTE }]
  if (ip !== null) out.push({ cle: `ip:${ip}`, max: ECHECS_MAX_PAR_IP })
  return out
}

function vivant(cle: string, maintenant: number): { debut: number; n: number } | null {
  const c = compteurs.get(cle)
  if (c === undefined || maintenant - c.debut >= FENETRE_CONNEXION_MS) return null
  return c
}

/** Vrai si l'un des deux compteurs a atteint son plafond. */
export function connexionBloquee(email: string, ip: string | null, maintenant: number = Date.now()): boolean {
  return cles(email, ip).some(({ cle, max }) => (vivant(cle, maintenant)?.n ?? 0) >= max)
}

/** Compte un échec sur les deux compteurs. */
export function noterEchecConnexion(email: string, ip: string | null, maintenant: number = Date.now()): void {
  if (compteurs.size > SEUIL_BALAYAGE) {
    for (const [k, v] of compteurs) if (maintenant - v.debut >= FENETRE_CONNEXION_MS) compteurs.delete(k)
  }
  for (const { cle } of cles(email, ip)) {
    const c = vivant(cle, maintenant)
    if (c === null) compteurs.set(cle, { debut: maintenant, n: 1 })
    else c.n += 1
  }
}

/** Pour les tests. */
export function reinitialiserLimiteurConnexion(): void {
  compteurs.clear()
}
