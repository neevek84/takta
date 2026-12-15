import { prisma } from '@/db/client'
import { canTransition, InvalidTransitionError } from '@/core/cra/state-machine'
import type { CraStatus } from '@/core/types'
import { actorOf, appendAudit } from '@/services/audit'
import { transitionCra } from '@/services/cra'
import { cloreEnvoiCourant } from './envois'

/**
 * Le **mode manuel** : le PDF signé par n'importe quel moyen — un autre outil
 * de signature, une signature à la main scannée — se dépose sur l'écran du
 * CRA. Il est archivé comme celui d'un outil du catalogue, et un CRA ENVOYE
 * passe à VALIDE.
 *
 * C'est le mode dégradé de Takta : il ne demande aucun outil configuré et
 * vaut pour un outil que le catalogue ne connaît pas.
 *
 * Le document n'est **pas** vérifié au-delà de sa forme : Takta ne sait pas
 * lire une signature d'un outil qu'il ne pilote pas. C'est le consultant qui
 * atteste, et le journal garde son nom.
 */

/** Identifiant écrit dans `SignatureRequest.provider` pour un dépôt manuel. */
export const PROVIDER_MANUEL = 'manuel'

/** 10 Mo : un CRA signé en fait quelques centaines de Ko. */
export const TAILLE_MAX_PDF_SIGNE = 10 * 1024 * 1024

export type DepotManuelRaison =
  | 'CRA_INTROUVABLE'
  | 'ETAT_INCOMPATIBLE'
  | 'SIGNATURE_EN_COURS'
  | 'DEJA_ARCHIVE'
  | 'FICHIER_VIDE'
  | 'FICHIER_TROP_GROS'
  | 'PAS_UN_PDF'

export type DepotManuelResultat = { ok: true; valide: boolean } | { ok: false; raison: DepotManuelRaison }

/** Les octets commencent-ils par l'en-tête d'un PDF (`%PDF-`) ? */
export function ressembleAUnPdf(octets: Uint8Array): boolean {
  const entete = [0x25, 0x50, 0x44, 0x46, 0x2d]
  return octets.length >= entete.length && entete.every((o, i) => octets[i] === o)
}

/**
 * Dépose le PDF signé d'un CRA.
 *
 * - Un CRA **ENVOYE** est validé, puis le PDF archivé.
 * - Un CRA **VALIDE** sans archive (validé à la main avant ce mode) reçoit
 *   seulement l'archive.
 * - Tout autre état est refusé, comme un envoi encore en attente chez un
 *   outil : il faut d'abord l'annuler, sinon deux signatures pourraient
 *   arriver pour le même mois.
 * - Une archive existante n'est jamais remplacée : un document signé se
 *   conserve.
 */
export async function deposerPdfSigne(
  userId: string,
  craId: string,
  octets: Uint8Array,
): Promise<DepotManuelResultat> {
  if (octets.length === 0) return { ok: false, raison: 'FICHIER_VIDE' }
  if (octets.length > TAILLE_MAX_PDF_SIGNE) return { ok: false, raison: 'FICHIER_TROP_GROS' }
  if (!ressembleAUnPdf(octets)) return { ok: false, raison: 'PAS_UN_PDF' }

  const cra = await prisma.cra.findFirst({
    where: { id: craId, userId },
    select: { id: true, status: true, mission: { select: { signataireNom: true, signataireEmail: true } } },
  })
  if (cra === null) return { ok: false, raison: 'CRA_INTROUVABLE' }

  const statut = cra.status as CraStatus
  const valider = canTransition(statut, 'VALIDER')
  if (!valider && statut !== 'VALIDE') return { ok: false, raison: 'ETAT_INCOMPATIBLE' }

  const demande = await prisma.signatureRequest.findUnique({
    where: { craId },
    select: { status: true, signedPdf: true },
  })
  if (demande?.signedPdf != null) return { ok: false, raison: 'DEJA_ARCHIVE' }
  if (demande?.status === 'EN_ATTENTE') return { ok: false, raison: 'SIGNATURE_EN_COURS' }

  // La validation d'abord : c'est elle qui arrête le mois et met les temps en
  // file vers Dolibarr. Si elle échoue (le CRA a bougé entre-temps), rien
  // n'est archivé.
  if (valider) {
    try {
      await transitionCra(userId, craId, 'VALIDER')
    } catch (err) {
      if (err instanceof InvalidTransitionError) return { ok: false, raison: 'ETAT_INCOMPATIBLE' }
      throw err
    }
  }

  const maintenant = new Date()
  await prisma.$transaction(async (tx) => {
    // Un envoi précédent (refusé, expiré, annulé) passe à l'historique avant
    // d'être remplacé, comme lors d'un renvoi.
    const precedent = await tx.signatureRequest.findUnique({ where: { craId }, select: { numero: true } })
    await cloreEnvoiCourant(tx, craId, maintenant)
    const champs = {
      provider: PROVIDER_MANUEL,
      status: 'SIGNE',
      signataireNom: cra.mission.signataireNom,
      signataireEmail: cra.mission.signataireEmail,
      numero: (precedent?.numero ?? 0) + 1,
      externalId: '',
      motifRefus: '',
      contenuFige: '',
      empreinte: '',
      origine: '',
      sentAt: maintenant,
      relances: 0,
      lastRelanceAt: null,
      completedAt: maintenant,
      abandoned: false,
      signedPdf: Buffer.from(octets),
    }
    await tx.signatureRequest.upsert({ where: { craId }, create: { craId, ...champs }, update: champs })
  })

  await appendAudit({
    ...(await actorOf(userId)),
    action: 'signature.recue',
    entityType: 'Cra',
    entityId: craId,
    payload: { mode: PROVIDER_MANUEL, statutAvant: statut, octets: octets.length },
  })

  return { ok: true, valide: valider }
}
