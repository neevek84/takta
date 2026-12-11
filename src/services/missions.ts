import { z } from 'zod'
import { prisma } from '@/db/client'
import { engagementVerrouille, libelleEngagement, tjmTenuParDolibarr } from '@/core/dolibarr/engagement'
// Trois chaînes, pas un import du service Dolibarr : `services/missions` ne
// dépend pas du connecteur, et ne doit pas commencer à le faire pour afficher
// une étiquette.
const PROVIDER_DOLIBARR = 'DOLIBARR'
const ENTITE_MISSION = 'Mission'
const ENTITE_LIGNE = 'MissionLine'
// Les correspondances qui rattachent une prestation à Dolibarr : sa tâche,
// une ligne de propale, une ligne de commande.
const ENTITES_LIGNE_DOLIBARR = [ENTITE_LIGNE, 'MissionLinePropalLine', 'MissionLineOrderLine']
import { getSettings } from './settings'
import { resolveMinutesParJour } from '@/core/rates/cascade'
import { LIEUX } from '@/core/types'
import type { CraStatus, DisplayUnit, EngagementSource, Lieu } from '@/core/types'
import { isLocked } from '@/core/cra/state-machine'
import { couvreLaLigne, estModeCra, type ModeCra } from '@/core/cra/perimetre'
import { appendAudit, actorOf } from './audit'
import { planifierTrajets } from './trajets'

export interface LineForGrid {
  id: string
  label: string
  missionLabel: string
  clientName: string
  displayUnit: DisplayUnit
  minutesParJour: number
  soldCentiemes: number
  allowedSlotIds: string[]
  /** lieu par défaut de la mission ; une saisie en hérite, et peut le changer */
  lieuDefaut: Lieu
  /** ce que couvre le CRA généré depuis cette prestation */
  modeCra: ModeCra
}

/**
 * `userId` optionnel, pour la même raison que sur `createClient` : une mission
 * se crée sans utilisateur dans des dizaines d'appels existants, et le journal
 * a besoin d'un acteur. Absent, l'acte revient à `SYSTEME` ; les server
 * actions le passent toujours.
 */
export async function createMission(args: {
  clientId: string
  label: string
  minutesParJour?: number | null
  signataireNom?: string
  signataireEmail?: string
  /**
   * Début de la mission, `'YYYY-MM-DD'`. Reprise de la période vendue quand la
   * commande en porte une, saisie à l'écran sinon. C'est elle qui alimente
   * `date_start` du projet Dolibarr.
   */
  startDate?: string | null
  userId?: string
  lieuDefaut?: Lieu
}): Promise<{ id: string }> {
  const m = await prisma.mission.create({
    data: {
      clientId: args.clientId,
      label: args.label,
      minutesParJour: args.minutesParJour ?? null,
      signataireNom: args.signataireNom ?? '',
      signataireEmail: args.signataireEmail ?? '',
      // Minuit UTC : la mission commence un **jour**, pas à un instant. Sans le
      // `Z`, le fuseau du serveur déciderait, et la date reculerait d'un jour
      // sur toute machine en avance sur GMT.
      startDate:
        args.startDate === undefined || args.startDate === null || args.startDate === ''
          ? null
          : new Date(`${args.startDate}T00:00:00Z`),
      lieuDefaut: args.lieuDefaut ?? 'DISTANCE',
    },
  })

  await appendAudit({
    ...(await actorOf(args.userId ?? '')),
    action: 'mission.creee',
    entityType: 'Mission',
    entityId: m.id,
    payload: {
      clientId: args.clientId,
      label: args.label,
      minutesParJour: args.minutesParJour ?? null,
    },
  })

  return { id: m.id }
}

export async function createLine(args: {
  missionId: string
  userId: string
  label: string
  soldCentiemes: number
  tjmCents: number
  displayUnit?: DisplayUnit
  minutesParJour?: number | null
  allowedSlotIds?: string[]
}): Promise<{ id: string }> {
  const settings = await getSettings()

  // Les deux écritures tiennent dans une seule transaction : une ligne sans
  // affectation n'existe pas dans le modèle — `listActiveLines` part des
  // affectations, donc une telle ligne serait invisible dans l'interface tout
  // en occupant la base, sans moyen de la supprimer.
  const cree = await prisma.$transaction(async (tx) => {
    const line = await tx.missionLine.create({
      data: {
        missionId: args.missionId,
        label: args.label,
        soldCentiemes: args.soldCentiemes,
        tjmCents: args.tjmCents,
        displayUnit: args.displayUnit ?? settings.defaultDisplayUnit,
        minutesParJour: args.minutesParJour ?? null,
        engagementSource: settings.defaultEngagementSource,
        allowedSlotIds: (args.allowedSlotIds ?? []).join(','),
      },
    })

    // Provision multi-consultants : l'affectation existe toujours, même à un seul.
    await tx.assignment.create({
      data: { lineId: line.id, userId: args.userId, soldCentiemes: args.soldCentiemes },
    })

    return { id: line.id }
  })

  // Hors de la transaction, et volontairement : le journal ne doit pas être
  // écrit dans une transaction qui peut encore être annulée — il attesterait
  // alors d'une prestation qui n'existe pas.
  await appendAudit({
    ...(await actorOf(args.userId)),
    action: 'prestation.creee',
    entityType: 'MissionLine',
    entityId: cree.id,
    payload: {
      missionId: args.missionId,
      label: args.label,
      soldCentiemes: args.soldCentiemes,
      tjmCents: args.tjmCents,
      displayUnit: args.displayUnit ?? settings.defaultDisplayUnit,
      minutesParJour: args.minutesParJour ?? null,
    },
  })

  return cree
}

export interface MissionForUser {
  id: string
  label: string
  clientId: string
  clientName: string
  /**
   * Le projet Dolibarr rattaché, `null` quand la mission est purement locale.
   *
   * L'écran le dit en toutes lettres : sans cette distinction, rien ne
   * permettait de voir qu'une mission ne pousserait jamais rien — et on ne
   * s'en apercevait qu'au premier CRA validé qui n'arrivait pas.
   */
  dolibarrProjectId: number | null
  /** durée d'une journée réellement appliquée, après cascade */
  minutesParJourEffectif: number
  /** surcharge portée par la mission elle-même, null si héritée */
  minutesParJourSurcharge: number | null
  /** contact signataire du CRA, porté par la mission et non par le client */
  signataireNom: string
  signataireEmail: string
  /** lieu par défaut des saisies de cette mission */
  lieuDefaut: Lieu
  /** ce que couvre un CRA de cette mission : toute la mission, ou une prestation */
  modeCra: ModeCra
  lines: Array<{
    id: string
    label: string
    soldCentiemes: number
    tjmCents: number
    displayUnit: DisplayUnit
    /**
     * D'où vient l'engagement de cette ligne. L'écran s'en sert pour ne pas
     * proposer de modifier des chiffres dont la source de vérité est ailleurs.
     */
    engagementSource: EngagementSource
    /** La tâche Dolibarr de cette prestation, `null` quand elle n'en a pas. */
    dolibarrTaskId: number | null
    /**
     * Jours vendus et TJM tenus par Dolibarr, donc en lecture seule ici : une
     * source Dolibarr **et** un lien encore en place (`verrousEffectifs`). Une
     * mission locale n'est jamais verrouillée, quelle que soit son étiquette.
     */
    engagementVerrouille: boolean
  }>
}

/**
 * Une mission est visible pour un utilisateur si elle n'a encore aucune
 * ligne (fraîchement créée, pas encore revendiquée — sinon la création
 * d'une première ligne serait impossible sur une base vide), ou si
 * l'utilisateur a une affectation sur au moins une de ses lignes. Les
 * lignes renvoyées sont filtrées de la même façon : seules celles
 * affectées à l'utilisateur apparaissent (une mission partagée par
 * plusieurs consultants ne fuit pas les lignes des autres).
 */
export async function listMissionsForUser(userId: string): Promise<MissionForUser[]> {
  const [missions, settings] = await Promise.all([
    prisma.mission.findMany({
      where: {
        archived: false,
        // Ranger un client range ses missions avec lui : sans cette condition,
        // elles resteraient dans la liste sous un client qui n'y est plus, et
        // l'archivage ne rangerait rien.
        client: { archived: false },
        OR: [{ lines: { none: {} } }, { lines: { some: { assignments: { some: { userId } } } } }],
      },
      include: {
        client: true,
        lines: { where: { archived: false, assignments: { some: { userId } } } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    getSettings(),
  ])

  // Les correspondances Dolibarr, en une requête pour toute la liste. Sans
  // filtre sur `userId` : une correspondance appartient à l'instance, pas à
  // celui qui l'a posée — c'est déjà la lecture que fait l'écran d'import.
  const liens = await prisma.externalLink.findMany({
    where: {
      provider: PROVIDER_DOLIBARR,
      entityType: { in: [ENTITE_MISSION, ENTITE_LIGNE] },
      entityId: {
        in: [...missions.map((m) => m.id), ...missions.flatMap((m) => m.lines.map((l) => l.id))],
      },
    },
    select: { entityType: true, entityId: true, externalId: true },
  })
  const externeDe = new Map(liens.map((l) => [`${l.entityType}|${l.entityId}`, Number(l.externalId)]))
  const verrous = await verrousEffectifs(missions.flatMap((m) => m.lines))

  return missions.map((m) => ({
    id: m.id,
    label: m.label,
    clientId: m.client.id,
    clientName: m.client.name,
    dolibarrProjectId: externeDe.get(`${ENTITE_MISSION}|${m.id}`) ?? null,
    minutesParJourEffectif: resolveMinutesParJour({
      mission: m.minutesParJour,
      client: m.client.minutesParJour,
      global: settings.minutesParJour,
    }),
    minutesParJourSurcharge: m.minutesParJour,
    signataireNom: m.signataireNom,
    signataireEmail: m.signataireEmail,
    lieuDefaut: m.lieuDefaut as Lieu,
    modeCra: estModeCra(m.modeCra) ? m.modeCra : 'MISSION',
    lines: m.lines.map((l) => ({
      id: l.id,
      label: l.label,
      soldCentiemes: l.soldCentiemes,
      tjmCents: l.tjmCents,
      displayUnit: l.displayUnit as DisplayUnit,
      engagementSource: l.engagementSource as EngagementSource,
      engagementVerrouille: verrous.get(l.id) === true,
      dolibarrTaskId: externeDe.get(`${ENTITE_LIGNE}|${l.id}`) ?? null,
    })),
  }))
}

export type UpdateLineResult =
  | { ok: true }
  | { ok: false; reason: 'ENGAGEMENT_EXTERNE'; message: string }
  | { ok: false; reason: 'NON_AFFECTE' }

/**
 * Les jours vendus et le TJM de ces prestations sont-ils **réellement** tenus
 * par Dolibarr ? Une entrée par identifiant de ligne.
 *
 * **Pourquoi la source seule ne suffit pas.** `engagementSource` est une
 * étiquette posée une fois et jamais retirée : une mission détachée de
 * Dolibarr la garde, et une prestation créée à la main en hérite quand le
 * réglage par défaut nomme une source Dolibarr. Se fier à elle seule laissait
 * des missions **locales** avec des chiffres impossibles à modifier, et aucun
 * document chez Dolibarr pour les modifier à la place.
 *
 * Le verrou exige donc les deux : une source Dolibarr, **et** un lien encore
 * en place — la mission rattachée à un projet, ou la ligne rattachée à une
 * tâche, une ligne de propale ou une ligne de commande.
 */
async function verrousEffectifs(
  lignes: Array<{ id: string; missionId: string; engagementSource: string }>,
): Promise<Map<string, boolean>> {
  const candidates = lignes.filter((l) => engagementVerrouille(l.engagementSource as EngagementSource))
  const verrous = new Map(lignes.map((l) => [l.id, false]))
  if (candidates.length === 0) return verrous

  const liens = await prisma.externalLink.findMany({
    where: {
      provider: PROVIDER_DOLIBARR,
      OR: [
        { entityType: ENTITE_MISSION, entityId: { in: candidates.map((l) => l.missionId) } },
        { entityType: { in: ENTITES_LIGNE_DOLIBARR }, entityId: { in: candidates.map((l) => l.id) } },
      ],
    },
    select: { entityType: true, entityId: true },
  })
  const missionsLiees = new Set(
    liens.filter((l) => l.entityType === ENTITE_MISSION).map((l) => l.entityId),
  )
  const lignesLiees = new Set(
    liens.filter((l) => l.entityType !== ENTITE_MISSION).map((l) => l.entityId),
  )

  for (const l of candidates) {
    verrous.set(l.id, missionsLiees.has(l.missionId) || lignesLiees.has(l.id))
  }
  return verrous
}

/**
 * Modifie une prestation.
 *
 * Le verrou de lecture seule sur les lignes issues d'une propale vit **ici**,
 * dans le service, et pas dans l'écran : le formulaire n'est qu'un des
 * appelants possibles, et le serveur est la seule barrière qui compte.
 *
 * Le verrou ne porte que sur les deux chiffres dont la source de vérité est
 * chez Dolibarr — jours vendus et TJM. Le libellé, l'unité d'affichage et les
 * créneaux autorisés restent locaux et modifiables.
 *
 * Un refus refuse **tout** le patch, y compris ce qui aurait pu passer : un
 * enregistrement partiel laisserait croire que le reste est passé aussi.
 */
export async function updateLine(args: {
  userId: string
  lineId: string
  label?: string
  soldCentiemes?: number
  tjmCents?: number
  displayUnit?: DisplayUnit
  allowedSlotIds?: string[]
}): Promise<UpdateLineResult> {
  const affectation = await prisma.assignment.findUnique({
    where: { lineId_userId: { lineId: args.lineId, userId: args.userId } },
    select: {
      line: {
        select: {
          id: true,
          missionId: true,
          engagementSource: true,
          soldCentiemes: true,
          tjmCents: true,
        },
      },
    },
  })
  if (affectation === null) return { ok: false, reason: 'NON_AFFECTE' }

  const ligne = affectation.line
  const verrouillee = (await verrousEffectifs([ligne])).get(ligne.id) === true
  // Renvoyer la valeur affichée n'est pas la modifier : le formulaire repose
  // les deux champs à chaque soumission, y compris quand ils sont en lecture
  // seule. Comparer, plutôt que refuser toute présence, évite un refus devant
  // lequel l'utilisateur n'aurait rien changé.
  const source = ligne.engagementSource as EngagementSource
  // Une tâche de projet ne porte aucun prix : sous elle, seul le nombre de
  // jours est tenu par Dolibarr, et le TJM reste une donnée locale.
  const tjmTenu = tjmTenuParDolibarr(source)
  const toucheEngagement =
    (args.soldCentiemes !== undefined && args.soldCentiemes !== ligne.soldCentiemes) ||
    (tjmTenu && args.tjmCents !== undefined && args.tjmCents !== ligne.tjmCents)

  if (verrouillee && toucheEngagement) {
    const chiffres = tjmTenu ? 'Les jours vendus et le TJM' : 'Les jours vendus'
    return {
      ok: false,
      reason: 'ENGAGEMENT_EXTERNE',
      // Le document est **nommé** : « la propale » sur un engagement repris
      // d'une commande enverrait chercher au mauvais endroit.
      message:
        `${chiffres} de cette prestation proviennent de la ${libelleEngagement(source)} ` +
        'à laquelle elle est rattachée. Modifiez-les dans Dolibarr, qui en reste maître : ' +
        'l’application ne modifie jamais un document commercial.',
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.missionLine.update({
      where: { id: args.lineId },
      data: {
        ...(args.label !== undefined && { label: args.label }),
        ...(args.soldCentiemes !== undefined && { soldCentiemes: args.soldCentiemes }),
        ...(args.tjmCents !== undefined && { tjmCents: args.tjmCents }),
        ...(args.displayUnit !== undefined && { displayUnit: args.displayUnit }),
        ...(args.allowedSlotIds !== undefined && {
          allowedSlotIds: args.allowedSlotIds.join(','),
        }),
      },
    })

    // La part affectée suit les jours vendus : `createLine` les initialise
    // égaux, les laisser diverger ici ferait mentir l'engagement affiché.
    if (args.soldCentiemes !== undefined) {
      await tx.assignment.update({
        where: { lineId_userId: { lineId: args.lineId, userId: args.userId } },
        data: { soldCentiemes: args.soldCentiemes },
      })
    }
  })

  return { ok: true }
}

export type SignataireResult = { ok: true } | { ok: false; erreur: string }

const signataireSchema = z
  .object({ nom: z.string().trim(), email: z.string().trim() })
  .refine((v) => v.email === '' || z.string().email().safeParse(v.email).success, {
    message: 'L’adresse électronique du signataire est invalide.',
  })
  // Un nom sans adresse produirait un destinataire qu'on ne peut pas joindre,
  // et donc un bouton « Envoyer pour signature » qui semble prêt sans l'être.
  .refine((v) => !(v.nom !== '' && v.email === ''), {
    message: 'Une adresse électronique est requise dès qu’un nom de signataire est renseigné.',
  })

/**
 * Renseigne le contact signataire d'une mission.
 *
 * Scopé par affectation : sans ligne affectée à l'utilisateur, la mission
 * n'est pas la sienne et il ne décide pas à qui son CRA est envoyé.
 *
 * Le signataire est porté par la **mission** et non par le client : un même
 * client peut porter plusieurs missions avec des interlocuteurs différents —
 * un chef de projet pour l'une, un responsable de service pour l'autre.
 */
export async function updateMissionSignataire(
  userId: string,
  missionId: string,
  patch: { nom: string; email: string },
): Promise<SignataireResult> {
  const valide = signataireSchema.safeParse(patch)
  if (!valide.success) {
    return { ok: false, erreur: valide.error.issues[0]?.message ?? 'Signataire invalide.' }
  }

  const mission = await prisma.mission.findFirst({
    where: { id: missionId, lines: { some: { assignments: { some: { userId } } } } },
    select: { id: true },
  })
  if (mission === null) {
    return { ok: false, erreur: 'Cette mission ne vous est pas affectée.' }
  }

  await prisma.mission.update({
    where: { id: missionId },
    data: { signataireNom: valide.data.nom, signataireEmail: valide.data.email },
  })
  return { ok: true }
}

export type LieuResult =
  | { ok: true; saisiesMisesAJour?: number }
  | { ok: false; erreur: string }

/**
 * Change le lieu par défaut d'une mission. Les saisies déjà écrites gardent le
 * leur — le lieu se fige à l'écriture, comme les heures —, **sauf** si
 * `appliquerAuxPlanifies` le demande : les jours à venir de la mission
 * suivent alors le nouveau lieu, et ceux qui passent chez le client reçoivent
 * leurs trajets.
 *
 * Sans cette option, passer une mission « chez le client » après en avoir
 * planifié les jours ne posait aucun trajet sur la planification : chaque jour
 * restait « à distance », et un clic sur la case gardait ce lieu d'origine.
 *
 * Les jours passés et les mois dont le CRA est validé ne bougent jamais : c'est
 * du réalisé, ou un document arrêté. Repasser « à distance » ne retire aucun
 * trajet déjà posé — ils sont posés une fois, puis l'agenda en fait ce qu'il
 * veut.
 *
 * Scopé par affectation, comme le signataire, et aux seules saisies de la
 * personne : un autre consultant de la mission garde sa planification.
 */
export async function updateMissionLieu(
  userId: string,
  missionId: string,
  lieu: string,
  options: {
    appliquerAuxPlanifies?: boolean
    /** 'YYYY-MM-DD' ; l'horloge du serveur par défaut, injectée par les tests */
    aujourdhui?: string
  } = {},
): Promise<LieuResult> {
  if (!(LIEUX as readonly string[]).includes(lieu)) return { ok: false, erreur: 'Lieu inconnu.' }

  const mission = await prisma.mission.findFirst({
    where: { id: missionId, lines: { some: { assignments: { some: { userId } } } } },
    select: { id: true },
  })
  if (mission === null) {
    return { ok: false, erreur: 'Cette mission ne vous est pas affectée.' }
  }

  if (options.appliquerAuxPlanifies !== true) {
    await prisma.mission.update({ where: { id: missionId }, data: { lieuDefaut: lieu } })
    return { ok: true }
  }

  const aujourdhui = options.aujourdhui ?? new Date().toISOString().slice(0, 10)
  const [{ dureeTrajetMinutes }, cras, aVenir] = await Promise.all([
    getSettings(),
    prisma.cra.findMany({
      where: { missionId, userId },
      select: { month: true, lineId: true, status: true },
    }),
    prisma.timeEntry.findMany({
      where: {
        userId,
        line: { missionId },
        date: { gte: new Date(`${aujourdhui}T00:00:00.000Z`) },
      },
      // Dans l'ordre du temps : un trajet se raccourcit contre ceux déjà
      // posés, et le résultat ne doit pas dépendre de l'ordre de la base.
      orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
      select: { id: true, lineId: true, date: true, lieu: true },
    }),
  ])

  // Fermé pour toute la mission, ou pour la seule prestation de la saisie.
  const fermes = cras.filter((c) => isLocked(c.status as CraStatus))
  const concernees = aVenir.filter((e) => {
    const mois = e.date.toISOString().slice(0, 7)
    return (
      e.lieu !== lieu &&
      !fermes.some(
        (c) => c.month.toISOString().slice(0, 7) === mois && couvreLaLigne(c.lineId, e.lineId),
      )
    )
  })

  // Tout ou rien : une mission passée chez le client dont la moitié des jours
  // seulement aurait suivi serait pire que l'état de départ. Le délai est
  // large, une année de planification se traite en une fois.
  await prisma.$transaction(
    async (tx) => {
      await tx.mission.update({ where: { id: missionId }, data: { lieuDefaut: lieu } })
      for (const saisie of concernees) {
        await tx.timeEntry.update({ where: { id: saisie.id }, data: { lieu } })
        await planifierTrajets(tx, { userId, entryId: saisie.id, dureeMinutes: dureeTrajetMinutes })
      }
    },
    { timeout: 60_000 },
  )

  return { ok: true, saisiesMisesAJour: concernees.length }
}

export type LibelleResult = { ok: true } | { ok: false; erreur: string }

/**
 * Renomme une mission. **Localement, et rien d'autre.**
 *
 * Le libellé était figé à la création : une faute de frappe, un intitulé qui
 * change en cours de contrat, et la seule issue était de supprimer la mission
 * — donc ses saisies et ses CRA — pour la recréer.
 *
 * Rien n'est poussé chez Dolibarr, et c'est une règle, pas un raccourci : le
 * projet distant porte la référence d'un bon de commande et le titre que le
 * client connaît. Le réécrire d'ici modifierait un document commercial, ce que
 * l'application ne fait jamais — c'est déjà ce que dit le verrou de
 * `updateLine` sur les jours vendus. La correspondance `mission → projet` n'est
 * pas touchée non plus : renommer ne repointe rien, et rompre le lien ferait
 * que les temps suivants ne partiraient plus.
 *
 * Scopé par affectation, comme le signataire : sans ligne affectée, la mission
 * n'est pas la sienne et il ne renomme pas celle d'un autre consultant.
 */
export async function updateMissionLabel(
  userId: string,
  missionId: string,
  label: string,
): Promise<LibelleResult> {
  const propre = label.trim()
  // Une mission sans libellé n'est plus reconnaissable dans la liste, et la
  // confirmation de suppression — recopier le libellé — n'aurait plus rien à
  // faire recopier.
  if (propre === '') return { ok: false, erreur: 'Le libellé de la mission ne peut pas être vide.' }

  const mission = await prisma.mission.findFirst({
    where: { id: missionId, lines: { some: { assignments: { some: { userId } } } } },
    select: { id: true, label: true },
  })
  if (mission === null) return { ok: false, erreur: 'Cette mission ne vous est pas affectée.' }

  // Rien à consigner quand rien ne change : le formulaire repose le champ à
  // chaque soumission, et une trace par ouverture d'écran noierait le journal.
  if (mission.label === propre) return { ok: true }

  await prisma.mission.update({ where: { id: missionId }, data: { label: propre } })

  // **Le libellé n'est pas décoratif** : il part dans le PDF envoyé au client
  // et nomme le projet chez Dolibarr. Le journal porte donc l'avant et l'après
  // — sans l'avant, on sait qu'un nom a changé sans savoir lequel.
  await appendAudit({
    ...(await actorOf(userId)),
    action: 'mission.renommee',
    entityType: 'Mission',
    entityId: missionId,
    payload: { avant: mission.label, apres: propre },
  })
  return { ok: true }
}

export async function listActiveLines(userId: string): Promise<LineForGrid[]> {
  const settings = await getSettings()

  const assignments = await prisma.assignment.findMany({
    where: { userId, line: { archived: false, mission: { archived: false } } },
    include: { line: { include: { mission: { include: { client: true } } } } },
    orderBy: [{ line: { position: 'asc' } }],
  })

  return assignments.map((a) => ({
    id: a.line.id,
    label: a.line.label,
    missionLabel: a.line.mission.label,
    clientName: a.line.mission.client.name,
    displayUnit: a.line.displayUnit as DisplayUnit,
    // La cascade complète, comme à l'écriture : afficher un facteur que le gel
    // ne figera pas ferait mentir chaque case du calendrier.
    minutesParJour: resolveMinutesParJour({
      line: a.line.minutesParJour,
      mission: a.line.mission.minutesParJour,
      client: a.line.mission.client.minutesParJour,
      global: settings.minutesParJour,
    }),
    soldCentiemes: a.soldCentiemes,
    allowedSlotIds: a.line.allowedSlotIds === '' ? [] : a.line.allowedSlotIds.split(','),
    lieuDefaut: a.line.mission.lieuDefaut as Lieu,
    modeCra: estModeCra(a.line.mission.modeCra) ? a.line.mission.modeCra : 'MISSION',
  }))
}

export type ModeCraResult = { ok: true } | { ok: false; erreur: string }

/**
 * Règle ce que couvre un CRA de cette mission : toute la mission, ou chacune
 * de ses prestations (`@/core/cra/perimetre`).
 *
 * **Rien n'est converti ici.** Les CRA déjà générés gardent ce qu'ils couvrent :
 * un CRA envoyé ou validé est un document que le client a vu, et le réglage ne
 * le réécrit pas. Le changement prend effet à la prochaine génération, qui
 * remplace d'elle-même un brouillon jamais envoyé de l'autre forme, et refuse
 * de doubler un CRA qui a vécu (`genererCra`).
 *
 * Scopé par affectation, comme le lieu et le signataire. Consigné sous
 * `reglage.modifie` : c'est un réglage, et il décide de ce qui se facture.
 */
export async function updateMissionModeCra(
  userId: string,
  missionId: string,
  mode: string,
): Promise<ModeCraResult> {
  if (!estModeCra(mode)) return { ok: false, erreur: 'Réglage de facturation inconnu.' }

  const mission = await prisma.mission.findFirst({
    where: { id: missionId, lines: { some: { assignments: { some: { userId } } } } },
    select: { id: true, modeCra: true },
  })
  if (mission === null) return { ok: false, erreur: 'Cette mission ne vous est pas affectée.' }

  // Le formulaire repose le champ à chaque soumission : rien à écrire ni à
  // consigner quand rien ne change.
  if (mission.modeCra === mode) return { ok: true }

  await prisma.mission.update({ where: { id: missionId }, data: { modeCra: mode } })
  await appendAudit({
    ...(await actorOf(userId)),
    action: 'reglage.modifie',
    entityType: 'Mission',
    entityId: missionId,
    payload: { modeCra: { avant: mission.modeCra, apres: mode } },
  })
  return { ok: true }
}
