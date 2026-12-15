import { prisma } from '@/db/client'
import { renderPdf } from '@/core/pdf/writer'
import { buildCraDocument, type CraDocument } from '@/core/cra/document'
import { layoutCraDocument } from '@/core/cra/layout'
import { zonesSignature } from '@/core/cra/signature-zones'
import type { SignatureChamp } from '@/core/signature/connector'
import type { DisplayUnit, TimeEntryKind } from '@/core/types'
import { readSettingsRow } from './settings'
import { couvreLaLigne, libelleDuCra, TOUTE_LA_MISSION } from '@/core/cra/perimetre'

export interface CraPdf {
  fileName: string
  bytes: Uint8Array
  /** le modèle qui a servi à composer le fichier, utile aux appelants et aux tests */
  document: CraDocument
  /**
   * Où signer, dans **ce** fichier.
   *
   * Rendu ici et pas recalculé par l'appelant : les zones viennent de la
   * position réellement occupée par les ancres dans les pages composées, et
   * une seconde géométrie finirait par désigner un autre endroit que le cadre
   * dessiné.
   */
  champs: ReadonlyArray<SignatureChamp>
}

export interface CraPdfTelechargement {
  fileName: string
  bytes: Uint8Array
  /** true = PDF signé servi tel quel, jamais recomposé */
  archive: boolean
}

/**
 * Retire accents, espaces, guillemets et séparateurs de chemin : ce nom part
 * dans un en-tête HTTP `Content-Disposition`, où un guillemet refermerait la
 * valeur et laisserait un libellé client piloter l'en-tête.
 */
export function nomFichierCra(clientNom: string, missionLabel: string, mois: string): string {
  const morceau = (brut: string): string =>
    brut
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

  return `CRA-${morceau(clientNom)}-${morceau(missionLabel)}-${mois}.pdf`
}

/**
 * Le mois d'un CRA, en 'YYYY-MM', **validé**.
 *
 * `libelleMois` et `joursDuMois` (noyau) ne valident pas leur entrée : un mois
 * hors calendrier y produirait « undefined NaN » et un tableau de jours vide,
 * c'est-à-dire un document silencieusement faux, destiné à être signé. La
 * validation a sa place ici, à la frontière qui les appelle, et pas dans le
 * noyau — c'est là que la donnée entre.
 *
 * Le cas n'est pas théorique, et les deux branches sont atteignables selon la
 * base : un millésime à cinq chiffres écrit par un script de reprise rend
 * `+012026-06-01…` sur Postgres — dont les sept premiers caractères ne sont
 * plus un mois — et une date illisible côté SQLite, où le pilote rend une
 * `Invalid Date` dont `toISOString` ne ferait qu'une exception opaque.
 */
function moisDuCra(month: Date): string {
  if (Number.isNaN(month.getTime())) {
    throw new Error('Mois de CRA invalide : la date du mois est illisible.')
  }

  const mois =
    `${String(month.getUTCFullYear()).padStart(4, '0')}` +
    `-${String(month.getUTCMonth() + 1).padStart(2, '0')}`

  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(mois)) {
    throw new Error(`Mois de CRA invalide : ${mois}.`)
  }
  return mois
}

interface ContexteCra {
  craId: string
  missionId: string
  /** la seule prestation que ce CRA couvre ; vide pour toute la mission */
  lineId: string
  /** le libellé imprimé : la mission, suivie de la prestation quand le CRA n'en couvre qu'une */
  missionLabel: string
  clientNom: string
  /** 'YYYY-MM' */
  mois: string
  signataireNom: string
  signataireEmail: string
  fileName: string
}

/**
 * Charge le contexte d'un CRA en le scopant sur son propriétaire. Le
 * `findFirstOrThrow` sur `{ id, userId }` est la garantie qu'aucun appelant ne
 * peut télécharger le CRA d'un autre en devinant un identifiant.
 */
async function chargerContexte(userId: string, craId: string): Promise<ContexteCra> {
  const cra = await prisma.cra.findFirstOrThrow({
    where: { id: craId, userId },
    include: { mission: { include: { client: true, lines: { select: { id: true, label: true } } } } },
  })

  const mois = moisDuCra(cra.month)
  // Un CRA par prestation se nomme par sa prestation aussi : deux commandes
  // d'un même projet, le même mois, donneraient sinon deux fichiers du même
  // nom — et le client ne saurait pas lequel il signe.
  const missionLabel = libelleDuCra(cra)
  return {
    craId: cra.id,
    missionId: cra.missionId,
    lineId: cra.lineId,
    missionLabel,
    clientNom: cra.mission.client.name,
    mois,
    signataireNom: cra.mission.signataireNom,
    signataireEmail: cra.mission.signataireEmail,
    fileName: nomFichierCra(cra.mission.client.name, missionLabel, mois),
  }
}

export async function buildCraPdf(userId: string, craId: string): Promise<CraPdf> {
  const contexte = await chargerContexte(userId, craId)
  // `readSettingsRow` est le seul endroit du dépôt qui porte les valeurs de
  // création du singleton : y passer garantit la ligne avant de la lire.
  const settings = await readSettingsRow()

  // Seules les prestations réellement affectées à l'utilisateur : une mission
  // partagée ne fait pas fuiter les lignes des autres consultants.
  //
  // Les lignes archivées ne sont **pas** exclues : une prestation archivée en
  // cours de mois a bien été servie, et l'écarter ferait disparaître du CRA du
  // temps réellement réalisé. Une ligne sans aucune cellule ne s'imprime de
  // toute façon pas (`buildCraDocument` la saute).
  //
  // Un CRA de prestation n'imprime que la sienne : c'est elle que la facture
  // de cette commande porte.
  const lignes = await prisma.missionLine.findMany({
    where: {
      missionId: contexte.missionId,
      assignments: { some: { userId } },
      ...(contexte.lineId === TOUTE_LA_MISSION ? {} : { id: contexte.lineId }),
    },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, label: true, soldCentiemes: true, displayUnit: true },
  })

  // **Toutes les périodes**, et non le seul mois du document : le bloc
  // d'engagement compare le consommé aux jours vendus du contrat entier, et le
  // borner au mois affiché donnerait un reste faux dès le deuxième mois de la
  // mission. `buildCraDocument` se charge de n'imprimer dans le tableau que le
  // réalisé du mois.
  const saisies = await prisma.timeEntry.findMany({
    where: { userId, lineId: { in: lignes.map((l) => l.id) } },
    orderBy: { date: 'asc' },
    select: {
      lineId: true,
      date: true,
      minutes: true,
      minutesParJour: true,
      startMinute: true,
      endMinute: true,
      kind: true,
    },
  })

  // Les mois que le client a déjà validés. Tout le reste du réalisé est « en
  // validation », le mois de ce document compris — son propre CRA n'est pas
  // encore validé au moment où on le compose.
  // Pour un CRA de prestation, ceux qui la couvrent : le sien, ou celui de
  // toute la mission d'avant un changement de réglage.
  const cras = await prisma.cra.findMany({
    where: { missionId: contexte.missionId, userId, status: 'VALIDE' },
    select: { month: true, lineId: true },
  })
  const moisValides = cras
    .filter((c) => contexte.lineId === TOUTE_LA_MISSION || couvreLaLigne(c.lineId, contexte.lineId))
    .filter((c) => !Number.isNaN(c.month.getTime()))
    .map((c) => c.month.toISOString().slice(0, 7))

  const document = buildCraDocument({
    emetteur: {
      nom: settings.emetteurNom,
      adresse: settings.emetteurAdresse,
      siret: settings.emetteurSiret,
      email: settings.emetteurEmail,
    },
    clientNom: contexte.clientNom,
    missionLabel: contexte.missionLabel,
    mois: contexte.mois,
    signataireNom: contexte.signataireNom,
    signataireEmail: contexte.signataireEmail,
    lignes: lignes.map((l) => ({ ...l, displayUnit: l.displayUnit as DisplayUnit })),
    moisValides,
    // Chaque saisie part avec **son** facteur figé à l'écriture. Reconvertir
    // ici depuis le réglage courant ferait changer un CRA validé sans qu'aucune
    // donnée n'ait bougé : le gel se casse en lecture, jamais en écriture.
    entries: saisies.map((s) => ({
      lineId: s.lineId,
      date: s.date.toISOString().slice(0, 10),
      minutes: s.minutes,
      minutesParJour: s.minutesParJour,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      kind: s.kind as TimeEntryKind,
    })),
  })

  const pages = layoutCraDocument(document)
  // Les zones se lisent dans les pages composées, jamais recalculées : c'est
  // la même vérité qui dessine le cadre et qui dit où signer.
  const zones = zonesSignature(pages)

  return {
    fileName: contexte.fileName,
    bytes: renderPdf(pages),
    document,
    champs: [
      { nature: 'SIGNATURE' as const, ...zones.signature },
      { nature: 'DATE' as const, ...zones.date },
    ],
  }
}

/**
 * Le document à servir : l'archive signée si elle existe, la regénération
 * sinon.
 *
 * **Un PDF signé ne se regénère jamais.** Le document que le client a signé
 * et le document que l'application recomposerait aujourd'hui sont deux objets
 * distincts ; seul le premier engage qui que ce soit.
 */
export async function getCraPdfForDownload(
  userId: string,
  craId: string,
): Promise<CraPdfTelechargement> {
  const contexte = await chargerContexte(userId, craId)

  const demande = await prisma.signatureRequest.findUnique({
    where: { craId: contexte.craId },
    select: { signedPdf: true },
  })

  if (demande?.signedPdf != null) {
    return {
      fileName: contexte.fileName.replace(/\.pdf$/, '-signe.pdf'),
      bytes: new Uint8Array(demande.signedPdf),
      archive: true,
    }
  }

  const { fileName, bytes } = await buildCraPdf(userId, craId)
  return { fileName, bytes, archive: false }
}
