'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import {
  confirmerDepuisPage,
  demanderCode,
  renouvelerDepuisPage,
  verifierCode,
} from '@/services/signature/lien-client'
import { approuverDepuisPage, refuserDepuisPage, type DecisionRaison } from '@/services/signature/integre'
import { autoriser } from '@/services/signature/limiteur'
import type { DecisionState } from '@/components/client/ApprobationIntegree'
import { ipClient } from '@/core/http/ip-client'
import { lienDeLaSession, ouvrirSession } from './session'

function jetonDe(formData: FormData): string {
  const j = String(formData.get('jeton') ?? '')
  return /^[0-9a-f]{64}$/.test(j) ? j : '0'.repeat(64)
}

/** L'adresse du client, vue par le proxy de confiance (voir `ipClient`). */
async function ip(): Promise<string | null> {
  const h = await headers()
  return ipClient((nom) => h.get(nom))
}

export async function demanderCodeAction(formData: FormData): Promise<void> {
  const jeton = jetonDe(formData)
  const r = await demanderCode(jeton)
  redirect(r.ok ? `/v/${jeton}?etape=code` : `/v/${jeton}?erreur=${r.raison}`)
}

export async function validerCodeAction(formData: FormData): Promise<void> {
  const jeton = jetonDe(formData)
  const adresse = await ip()
  if (adresse !== null && !autoriser(adresse)) redirect(`/v/${jeton}?etape=code&erreur=LIMITE`)

  const r = await verifierCode(jeton, String(formData.get('code') ?? ''))
  if (!r.ok) redirect(`/v/${jeton}?etape=code&erreur=${r.raison}`)

  await ouvrirSession(jeton, r.lienId)
  redirect(`/v/${jeton}`)
}

/**
 * Appelée par le cadre de signature quand il annonce « signé » ou « refusé ».
 * Ne transmet **rien** de ce que le navigateur raconte : le service relit
 * l'état chez le prestataire.
 */
export async function confirmerSignature(jeton: string): Promise<void> {
  const lienId = await lienDeLaSession(jeton)
  if (lienId === null) return
  await confirmerDepuisPage(lienId)
  revalidatePath(`/v/${jeton}`)
}

export async function renouvelerSignature(jeton: string): Promise<void> {
  const lienId = await lienDeLaSession(jeton)
  if (lienId === null) return
  await renouvelerDepuisPage(lienId)
  revalidatePath(`/v/${jeton}`)
}

const MESSAGES_DECISION: Record<DecisionRaison | 'SESSION', string> = {
  SESSION: 'Votre session a expiré. Rechargez la page et demandez un nouveau code.',
  LIEN: 'Ce lien n’est plus valable. Utilisez le lien du dernier courriel reçu.',
  ETAT: 'Ce compte-rendu n’attend plus de décision. Rechargez la page pour voir son état.',
  DOCUMENT: 'Le document a changé depuis l’ouverture de la page. Rechargez-la avant de décider.',
  CASE: 'Cochez la case pour confirmer que vous approuvez ce compte-rendu.',
  NOM: 'Indiquez votre nom.',
  TRAITS: 'La signature dessinée n’a pas pu être lue. Effacez-la et recommencez, ou approuvez sans dessin.',
  MOTIF: 'Indiquez le motif du refus.',
}

async function contexteRequete(): Promise<{ ip: string | null; navigateur: string | null }> {
  const h = await headers()
  return { ip: ipClient((nom) => h.get(nom)), navigateur: h.get('user-agent') }
}

function lireTraits(formData: FormData): unknown {
  try {
    return JSON.parse(String(formData.get('traits') ?? '[]'))
  } catch {
    return null
  }
}

/**
 * Signature intégrée : le client approuve. La session client, ouverte par
 * le code, est la seule garde ; tout le reste est revérifié par le service.
 */
export async function approuverAction(
  jeton: string,
  _prev: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const lienId = await lienDeLaSession(jeton)
  if (lienId === null) return { erreur: MESSAGES_DECISION.SESSION }
  const r = await approuverDepuisPage(
    lienId,
    {
      accepte: formData.get('accepte') === 'oui',
      nom: String(formData.get('nom') ?? ''),
      traits: lireTraits(formData),
      empreinte: String(formData.get('empreinte') ?? ''),
    },
    await contexteRequete(),
  )
  if (!r.ok) return { erreur: MESSAGES_DECISION[r.raison] }
  revalidatePath(`/v/${jeton}`)
  return null
}

/** Signature intégrée : le client refuse, avec un motif. */
export async function refuserAction(
  jeton: string,
  _prev: DecisionState,
  formData: FormData,
): Promise<DecisionState> {
  const lienId = await lienDeLaSession(jeton)
  if (lienId === null) return { erreur: MESSAGES_DECISION.SESSION }
  const r = await refuserDepuisPage(
    lienId,
    { motif: String(formData.get('motif') ?? ''), empreinte: String(formData.get('empreinte') ?? '') },
    await contexteRequete(),
  )
  if (!r.ok) return { erreur: MESSAGES_DECISION[r.raison] }
  revalidatePath(`/v/${jeton}`)
  return null
}
