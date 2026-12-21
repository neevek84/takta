/**
 * La signature intégrée : **Takta sert lui-même d'outil de signature**, sans
 * prestataire.
 *
 * Le parcours du client ne change pas — lien `/v/…`, code à usage unique par
 * courriel, contenu figé à l'envoi. Seul ce qui remplace le cadre de
 * l'outil est neuf : une case « j'approuve », le nom tapé, une signature
 * dessinée facultative, ou un refus motivé. Ce que le client a fait est gardé
 * en preuve (`SignatureRequest.preuve`), puis passe par **le même
 * applicateur** que les webhooks des prestataires (`applySignatureStatus`).
 *
 * Le connecteur ci-dessous joue le rôle du prestataire pour le reste du
 * circuit — balayage, rafraîchissement, relances, annulation — qui ne sait
 * pas qu'il n'y en a pas : son « état » est la preuve, son « document signé »
 * est le PDF scellé composé depuis le contenu figé.
 *
 * **Ces fonctions n'ont pas de `userId`**, comme celles de `lien-client.ts` :
 * leur garde est la session client, ouverte par le code à usage unique.
 */
import { randomBytes } from 'node:crypto'
import { prisma } from '@/db/client'
import type {
  SignatureConnector,
  SignatureDepot,
  SignatureEnvoi,
  SignatureEtat,
} from '@/core/signature/connector'
import { lireContenu } from '@/core/signature/contenu-fige'
import {
  MOTIF_MAX,
  composerPdfScelle,
  lirePreuve,
  nettoyerNavigateur,
  nettoyerNom,
  normaliserTraits,
  serialiserPreuve,
  type PreuveIntegree,
} from '@/core/signature/preuve'
import type { Mailer } from '@/services/notify'
import { applySignatureStatus, type SignatureEffet } from './apply'
import { JETON_INTEGRE, PROVIDER_INTEGRE } from './constants'

export function createIntegreConnector(): SignatureConnector {
  return {
    provider: PROVIDER_INTEGRE,

    async send(envoi: SignatureEnvoi): Promise<SignatureDepot> {
      // Rien ne part nulle part : le document est déjà figé en base par
      // l'envoi. L'identifiant change à chaque envoi, pour qu'une preuve ne
      // serve jamais qu'au sien.
      return {
        externalId: `takta-${envoi.reference}-${randomBytes(6).toString('hex')}`,
        jetonSignataire: JETON_INTEGRE,
      }
    },

    async status(externalId: string): Promise<SignatureEtat> {
      const demande = await prisma.signatureRequest.findFirst({
        where: { externalId, provider: PROVIDER_INTEGRE },
        select: { preuve: true, motifRefus: true },
      })
      const preuve = demande === null ? null : lirePreuve(demande.preuve)
      if (preuve === null || preuve.externalId !== externalId) return { statut: 'EN_ATTENTE', motifRefus: null }
      return preuve.decision === 'APPROUVE'
        ? { statut: 'SIGNE', motifRefus: null }
        : { statut: 'REFUSE', motifRefus: demande!.motifRefus }
    },

    async download(externalId: string): Promise<Uint8Array> {
      const demande = await prisma.signatureRequest.findFirst({
        where: { externalId, provider: PROVIDER_INTEGRE },
        select: { preuve: true, contenuFige: true, empreinte: true, signataireNom: true, signataireEmail: true },
      })
      if (demande === null) throw new Error('Envoi inconnu.')
      const preuve = lirePreuve(demande.preuve)
      if (preuve === null || preuve.externalId !== externalId || preuve.decision !== 'APPROUVE') {
        throw new Error('Aucune approbation pour cet envoi.')
      }
      return composerPdfScelle({
        document: lireContenu(demande.contenuFige),
        empreinteContenu: demande.empreinte,
        preuve,
        destinataire: { nom: demande.signataireNom, email: demande.signataireEmail },
      })
    },

    async renouveler(): Promise<string> {
      // Rien n'expire chez un prestataire qui n'existe pas : le lien du
      // client reste celui qu'il a reçu.
      return JETON_INTEGRE
    },

    async annuler(): Promise<void> {
      // Les liens sont révoqués par l'appelant ; il n'y a pas d'enveloppe à retirer.
    },

    async urlEmbarquee(): Promise<string> {
      // La page montre son propre bloc d'approbation, pas un cadre.
      return ''
    },
  }
}

export type DecisionRaison =
  /** lien remplacé, retiré, ou envoi qui n'est pas une signature intégrée */
  | 'LIEN'
  /** l'envoi n'attend plus de décision : déjà signé, refusé, ou annulé */
  | 'ETAT'
  /** le contenu affiché n'est plus celui de l'envoi en cours */
  | 'DOCUMENT'
  | 'CASE'
  | 'NOM'
  | 'TRAITS'
  | 'MOTIF'

export type DecisionResultat = { ok: true; effet: SignatureEffet } | { ok: false; raison: DecisionRaison }

interface ContexteRequete {
  ip: string | null
  navigateur: string | null
}

/** L'envoi en cours de ce lien, s'il attend encore une décision du client. */
async function envoiOuvert(lienId: string) {
  const lien = await prisma.lienClient.findUnique({ where: { id: lienId } })
  if (lien === null || lien.revokedAt !== null) return { erreur: 'LIEN' as const }
  const demande = await prisma.signatureRequest.findUnique({
    where: { craId: lien.craId },
    select: {
      craId: true, numero: true, status: true, provider: true, externalId: true,
      empreinte: true, preuve: true, signataireEmail: true,
    },
  })
  if (demande === null || demande.numero !== lien.numero || demande.provider !== PROVIDER_INTEGRE) {
    return { erreur: 'LIEN' as const }
  }
  if (demande.status !== 'EN_ATTENTE' || demande.preuve !== '' || demande.externalId === '') {
    return { erreur: 'ETAT' as const }
  }
  return { erreur: undefined, lien, demande }
}

/**
 * Écrit la preuve **une seule fois** : gardée sur l'état, l'envoi et une
 * preuve encore vide. Deux onglets qui approuvent en même temps n'en
 * produisent qu'une ; le second rend `ETAT`.
 */
async function poserPreuve(
  demande: { craId: string; numero: number; externalId: string },
  preuve: PreuveIntegree,
  motifRefus = '',
): Promise<boolean> {
  const { count } = await prisma.signatureRequest.updateMany({
    where: {
      craId: demande.craId,
      numero: demande.numero,
      externalId: demande.externalId,
      status: 'EN_ATTENTE',
      preuve: '',
    },
    // Le motif d'un refus est écrit avec la preuve, pas après : si
    // l'applicateur échoue, le balayage le relit par `status()`. Il ne va
    // jamais dans la preuve elle-même, qui finit dans le PDF.
    data: { preuve: serialiserPreuve(preuve), ...(motifRefus !== '' ? { motifRefus } : {}) },
  })
  return count === 1
}

/**
 * Le client approuve le CRA qu'il a sous les yeux.
 *
 * **Rien de ce que le navigateur envoie n'est cru sur parole** : la session
 * client a été ouverte par le code, l'envoi doit être celui du lien, et
 * l'empreinte que la page montrait doit être celle du contenu figé en base —
 * sans quoi le client approuverait autre chose que ce qu'il a lu.
 */
export async function approuverDepuisPage(
  lienId: string,
  saisie: { accepte: boolean; nom: string; traits: unknown; empreinte: string },
  requete: ContexteRequete,
  deps: { mailer?: Mailer | null; maintenant?: Date } = {},
): Promise<DecisionResultat> {
  const ouvert = await envoiOuvert(lienId)
  if (ouvert.erreur !== undefined) return { ok: false, raison: ouvert.erreur }
  const { lien, demande } = ouvert

  if (saisie.empreinte !== demande.empreinte) return { ok: false, raison: 'DOCUMENT' }
  if (!saisie.accepte) return { ok: false, raison: 'CASE' }
  const nom = nettoyerNom(saisie.nom)
  if (nom === '') return { ok: false, raison: 'NOM' }
  const traits = normaliserTraits(saisie.traits)
  if (traits === null) return { ok: false, raison: 'TRAITS' }

  const preuve: PreuveIntegree = {
    version: 1,
    decision: 'APPROUVE',
    externalId: demande.externalId,
    numero: demande.numero,
    nom,
    traits,
    email: demande.signataireEmail,
    le: (deps.maintenant ?? new Date()).toISOString(),
    ip: requete.ip,
    navigateur: nettoyerNavigateur(requete.navigateur),
    empreinteContenu: demande.empreinte,
    lienId: lien.id,
  }
  if (!(await poserPreuve(demande, preuve))) return { ok: false, raison: 'ETAT' }

  // La preuve est écrite : si l'applicateur échoue ici (base occupée), le
  // balayage relira `status()`, qui rend SIGNE, et terminera le travail.
  const effet = await applySignatureStatus({
    craId: demande.craId,
    externalId: demande.externalId,
    statut: 'SIGNE',
    connector: createIntegreConnector(),
    mailer: deps.mailer ?? null,
  })
  return { ok: true, effet }
}

/** Le client refuse, avec un motif — c'est ce motif que le consultant reçoit. */
export async function refuserDepuisPage(
  lienId: string,
  saisie: { motif: string; empreinte: string },
  requete: ContexteRequete,
  deps: { mailer?: Mailer | null; maintenant?: Date } = {},
): Promise<DecisionResultat> {
  const ouvert = await envoiOuvert(lienId)
  if (ouvert.erreur !== undefined) return { ok: false, raison: ouvert.erreur }
  const { lien, demande } = ouvert

  if (saisie.empreinte !== demande.empreinte) return { ok: false, raison: 'DOCUMENT' }
  const motif = saisie.motif.trim().slice(0, MOTIF_MAX)
  if (motif === '') return { ok: false, raison: 'MOTIF' }

  const preuve: PreuveIntegree = {
    version: 1,
    decision: 'REFUSE',
    externalId: demande.externalId,
    numero: demande.numero,
    nom: '',
    traits: [],
    email: demande.signataireEmail,
    le: (deps.maintenant ?? new Date()).toISOString(),
    ip: requete.ip,
    navigateur: nettoyerNavigateur(requete.navigateur),
    empreinteContenu: demande.empreinte,
    lienId: lien.id,
  }
  if (!(await poserPreuve(demande, preuve, motif))) return { ok: false, raison: 'ETAT' }
  const effet = await applySignatureStatus({
    craId: demande.craId,
    externalId: demande.externalId,
    statut: 'REFUSE',
    motifRefus: motif,
    connector: createIntegreConnector(),
    mailer: deps.mailer ?? null,
  })
  return { ok: true, effet }
}
