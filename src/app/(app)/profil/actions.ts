'use server'

import { annoncer } from '@/services/annonce'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireUser } from '@/auth'
import { revoquerAcces } from '@/services/mcp/oauth'
import { disconnectGoogle } from '@/services/google/connect'
import {
  definirIdentifiantDolibarr,
  oublierIdentifiantDolibarr,
} from '@/services/dolibarr/utilisateur'
import { definirVueParDefaut } from '@/services/saisie/vue-par-defaut'
import { estVue, type Vue } from '@/core/saisie/vue'

export type ProfilState = { ok: boolean; message: string } | null

/**
 * `requireUser()` et non `exigerAdministration()` : ce sont les réglages de la
 * personne, et un consultant doit pouvoir les poser. Le cloisonnement est
 * ailleurs — chaque fonction appelée ne touche que le compte de la session, et
 * l'identifiant visé n'est jamais lu du formulaire.
 */
export async function enregistrerIdentifiantDolibarr(
  _precedent: ProfilState,
  formData: FormData,
): Promise<ProfilState> {
  const user = await requireUser()
  const brut = String(formData.get('identifiant') ?? '').trim()

  if (brut === '') {
    await oublierIdentifiantDolibarr(user.id)
    revalidatePath('/profil')
    return {
      ok: true,
      message:
        'Correspondance rompue. Vos CRA ne partiront plus vers Dolibarr tant qu’aucun identifiant ' +
        'n’est renseigné — rien n’a été supprimé dans Dolibarr.',
    }
  }

  if (!/^\d+$/.test(brut)) {
    return {
      ok: false,
      message:
        'L’identifiant de l’utilisateur Dolibarr est un nombre — celui de votre fiche utilisateur, ' +
        'pas votre identifiant de connexion. Dans Dolibarr : Utilisateurs & groupes, ouvrez votre ' +
        'fiche, le nombre est à la fin de son adresse (…?id=3).',
    }
  }

  const r = await definirIdentifiantDolibarr(user.id, Number(brut))
  revalidatePath('/profil')
  return r.ok
    ? { ok: true, message: `Vos temps partiront sous l’utilisateur Dolibarr n° ${brut}.` }
    : { ok: false, message: r.motif }
}

/**
 * Déconnecte l'agenda de la session — au sens strict : les jetons stockés ici
 * sont effacés, rien de plus. L'autorisation accordée chez Google reste active
 * jusqu'à ce que la personne l'y retire elle-même ; l'écran le dit.
 */
export async function deconnecterGoogle(): Promise<void> {
  const user = await requireUser()
  await disconnectGoogle(user.id)
  await annoncer('Votre agenda Google est déconnecté.')
  revalidatePath('/profil')
}

// `Record<Vue, …>` et non `Record<string, …>` : une vue ajoutée à `estVue`
// sans libellé ici ne compile plus, au lieu d'écrire « undefined » à l'écran.
const LIBELLE_VUE: Record<Vue, string> = {
  CALENDRIER: 'Calendrier',
  TROIS_MOIS: '3 mois',
  TABLEAU: 'Tableau multi-CRA',
  TABLEAU_TROIS_MOIS: 'Tableau 3 mois',
}

/**
 * Comme `enregistrerIdentifiantDolibarr` : la vue vise le compte de la
 * session, jamais un champ du formulaire — et une valeur qui n'est pas une
 * des vues reconnues (formulaire falsifié, ancien libellé) est refusée
 * plutôt qu'écrite telle quelle.
 */
export async function enregistrerVueParDefaut(
  _precedent: ProfilState,
  formData: FormData,
): Promise<ProfilState> {
  const user = await requireUser()
  const brut = String(formData.get('vue') ?? '')

  if (!estVue(brut)) {
    return { ok: false, message: 'Vue inconnue : rien n’a été enregistré.' }
  }

  await definirVueParDefaut(user.id, brut)
  revalidatePath('/profil')
  return { ok: true, message: `La saisie s’ouvrira désormais sur la vue « ${LIBELLE_VUE[brut]} ».` }
}

/**
 * Coupe tous les accès que ce compte a accordés à des assistants (claude.ai,
 * Claude Code). Le jeton fixe `CRA_MCP_TOKEN`, lui, vit dans l'environnement
 * et se change là.
 */
export async function revoquerAssistants(): Promise<void> {
  const user = await requireUser()
  const n = await revoquerAcces(user.id)
  revalidatePath('/profil')
  redirect(
    `/profil?tone=success&message=${encodeURIComponent(
      n === 0 ? 'Aucun accès à couper.' : 'Accès des assistants coupés. Ils devront demander à nouveau votre autorisation.',
    )}`,
  )
}
