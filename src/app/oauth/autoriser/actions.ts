'use server'

import { redirect } from 'next/navigation'
import { requireUser } from '@/auth'
import { accorderCode, adresseDeRetour, verifierDemande } from '@/services/mcp/oauth'

const CHAMPS = [
  'client_id',
  'redirect_uri',
  'response_type',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const

/**
 * La réponse de la personne à l'écran de consentement.
 *
 * La demande est **revérifiée ici** : les champs cachés du formulaire viennent
 * du navigateur, et c'est ce geste-ci, pas l'affichage, qui émet un code.
 */
export async function repondre(formData: FormData): Promise<void> {
  const user = await requireUser()
  const p: Record<string, string | undefined> = {}
  for (const champ of CHAMPS) {
    const v = formData.get(champ)
    if (typeof v === 'string') p[champ] = v
  }

  const v = await verifierDemande(p)
  if (!v.ok) {
    if (v.renvoyable) {
      redirect(adresseDeRetour(v.redirectUri, { error: v.erreur, error_description: v.message, state: v.state }))
    }
    redirect('/oauth/autoriser?invalide=1')
  }

  if (formData.get('decision') !== 'autoriser') {
    redirect(adresseDeRetour(v.demande.redirectUri, { error: 'access_denied', state: v.demande.state }))
  }

  const code = await accorderCode(user.id, v.demande)
  redirect(adresseDeRetour(v.demande.redirectUri, { code, state: v.demande.state }))
}
