import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { listActiveLines } from '@/services/missions'
import { getEntriesRange, getLineEngagementTotals, saveEntry } from '@/services/time-entries'
import { getSettings } from '@/services/settings'
import {
  getCra,
  listCrasEnSouffrance,
  listCrasNonClotures,
  listCrasSuivi,
  type CraView,
} from '@/services/cra'
import { genererCra } from '@/services/cra-generation'
import { computeEngagement } from '@/core/engagement/compute'
import { parseQuantity } from '@/core/time/units'
import { ETATS_PAR_DEFAUT, ETATS_SUIVI, type EtatSuivi } from '@/core/cra/etat-suivi'

/**
 * Les outils que le serveur MCP expose.
 *
 * **Chaque outil passe par un service, jamais par Prisma.** Les services
 * portent déjà le scope par `userId`, le verrou du mois, l'affectation, la
 * capacité et le journal de preuve : un outil qui écrirait lui-même en base
 * contournerait tout cela. Un outil MCP est un écran de plus, rien d'autre.
 *
 * **Ce qui n'est pas exposé, volontairement** : l'envoi d'un CRA au client,
 * sa validation, la conversion du prévisionnel échu. Ce sont des gestes qui
 * engagent (un courriel part, des temps partent chez Dolibarr) et qui restent
 * à l'écran, où la personne les fait elle-même.
 */
export interface OutilMcp {
  name: string
  title: string
  description: string
  schema: z.ZodObject
  /** `true` : l'outil ne modifie rien. */
  lecture: boolean
  executer: (userId: string, args: never) => Promise<unknown>
}

const MOIS = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois attendu au format AAAA-MM.')
  .describe('Mois au format AAAA-MM, par exemple 2026-12.')
const DATE = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.')
  .describe('Date au format AAAA-MM-JJ.')

/** Ce qu'une vue de l'écran affiche au plus : trois mois. */
const PLAGE_MAX_JOURS = 93

/** Aujourd'hui, côté serveur : exactement la règle de la saisie à l'écran. */
function aujourdhui(): string {
  return new Date().toISOString().slice(0, 10)
}

function jours(centiemes: number): number {
  return centiemes / 100
}

/** L'écran se rafraîchit comme après un geste fait à la main. */
function rafraichir(...chemins: string[]): void {
  for (const chemin of chemins) {
    try {
      revalidatePath(chemin)
    } catch {
      // Hors d'un rendu Next (tests, script) : rien à rafraîchir.
    }
  }
}

function vueCra(c: CraView) {
  return {
    craId: c.id,
    mois: c.month,
    statut: c.status,
    mission: c.missionLabel,
    client: c.clientName,
    prestation: c.prestationLabel,
    joursRealises: jours(c.synthese.totalCentiemes),
    joursServis: c.synthese.joursServis,
    detail: c.synthese.lignes.map((l) => ({ prestation: l.label, jours: jours(l.centiemes) })),
    previsionnelAAnnuler: c.previsionnelAAnnuler,
    signataire: c.signataireEmail === '' ? null : { nom: c.signataireNom, email: c.signataireEmail },
    signature:
      c.signature === null
        ? null
        : {
            statut: c.signature.status,
            envoi: c.signature.numero,
            envoyeLe: c.signature.sentAt,
            relances: c.signature.relances,
            abandonnee: c.signature.abandoned,
            motifRefus: c.signature.motifRefus === '' ? null : c.signature.motifRefus,
          },
    facture: c.invoiceNumber,
    factureLe: c.invoicedAt,
    payeLe: c.paidAt,
    iraDansDolibarr: c.iraDansDolibarr,
  }
}

const lister_prestations = {
  name: 'lister_prestations',
  title: 'Lister mes prestations',
  description:
    "Liste les prestations (lignes de mission) sur lesquelles je peux saisir du temps, avec leur mission, leur client, leur unité de saisie, les créneaux de la journée et l'engagement (jours vendus, réalisés, prévus, restants). Le `lineId` sert à saisir du temps et à générer un CRA.",
  schema: z.object({}),
  lecture: true,
  executer: async (userId: string) => {
    const [lignes, settings] = await Promise.all([listActiveLines(userId), getSettings()])
    const totaux = await getLineEngagementTotals(
      userId,
      lignes.map((l) => l.id),
    )
    return {
      aujourdhui: aujourdhui(),
      creneaux: settings.slots.map((s) => ({
        slotId: s.id,
        libelle: s.label,
        jours: jours(s.centiemes),
      })),
      prestations: lignes.map((l) => {
        const e = computeEngagement({ venduCentiemes: l.soldCentiemes, entries: totaux[l.id] ?? [] })
        return {
          lineId: l.id,
          prestation: l.label,
          mission: l.missionLabel,
          client: l.clientName,
          unite: l.displayUnit,
          minutesParJour: l.minutesParJour,
          creneauxPrevus: l.allowedSlotIds,
          lieuParDefaut: l.lieuDefaut,
          craPar: l.modeCra,
          engagement: {
            joursVendus: jours(e.venduCentiemes),
            joursRealises: jours(e.realiseCentiemes),
            joursPrevus: jours(e.prevuCentiemes),
            joursRestants: jours(e.resteCentiemes),
            joursEnDepassement: jours(e.depassementCentiemes),
          },
        }
      }),
    }
  },
}

const lireSaisiesSchema = z.object({ du: DATE, au: DATE })
const lire_saisies = {
  name: 'lire_saisies',
  title: 'Lire mes saisies de temps',
  description:
    'Lit les saisies de temps entre deux dates incluses (trois mois au plus) : date, prestation, quantité en jours, réalisé ou prévisionnel, créneau.',
  schema: lireSaisiesSchema,
  lecture: true,
  executer: async (userId: string, args: z.infer<typeof lireSaisiesSchema>) => {
    if (Number.isNaN(Date.parse(args.du)) || Number.isNaN(Date.parse(args.au))) {
      throw new ErreurOutil('Date inexistante.')
    }
    if (args.au < args.du) throw new ErreurOutil('« au » précède « du ».')
    const ecart = (Date.parse(args.au) - Date.parse(args.du)) / 86_400_000
    if (ecart > PLAGE_MAX_JOURS) throw new ErreurOutil('La plage dépasse trois mois.')

    const [saisies, lignes] = await Promise.all([
      getEntriesRange(userId, args),
      listActiveLines(userId),
    ])
    const ligne = new Map(lignes.map((l) => [l.id, l]))
    return {
      saisies: saisies.map((s) => ({
        date: s.date,
        lineId: s.lineId,
        prestation: ligne.get(s.lineId)?.label ?? null,
        mission: ligne.get(s.lineId)?.missionLabel ?? null,
        nature: s.kind,
        jours: Math.round((s.minutes / s.minutesParJour) * 100) / 100,
        minutes: s.minutes,
        creneau: s.slotId === '' ? null : s.slotId,
        lieu: s.lieu,
      })),
    }
  },
}

const saisirSchema = z.object({
  lineId: z.string().min(1).describe('La prestation, telle que `lister_prestations` la nomme.'),
  date: DATE,
  quantite: z
    .string()
    .describe(
      "La quantité, dans l'unité de la prestation : « 1 » ou « 0,5 » (jours), « 3h30 » (heures). « 0 » supprime la saisie.",
    ),
  slotId: z
    .string()
    .optional()
    .describe('Le créneau (voir `lister_prestations`). Absent : journée entière.'),
})
const saisir_temps = {
  name: 'saisir_temps',
  title: 'Saisir du temps',
  description:
    "Pose, modifie ou supprime (quantité 0) une saisie de temps sur une prestation. Un jour passé est enregistré en réalisé, aujourd'hui et un jour à venir en prévisionnel : c'est l'horloge du serveur qui décide, comme à l'écran. Un mois dont le CRA est envoyé ou validé est fermé.",
  schema: saisirSchema,
  lecture: false,
  executer: async (userId: string, args: z.infer<typeof saisirSchema>) => {
    const ligne = (await listActiveLines(userId)).find((l) => l.id === args.lineId)
    if (ligne === undefined) {
      throw new ErreurOutil('Prestation inconnue, archivée ou non affectée.')
    }
    const minutes = parseQuantity(args.quantite, ligne.displayUnit, ligne.minutesParJour)
    if (minutes === null) throw new ErreurOutil(`Quantité illisible : « ${args.quantite} ».`)

    const nature = args.date >= aujourdhui() ? 'PREVISIONNEL' : 'REALISE'
    const r = await saveEntry({
      userId,
      lineId: args.lineId,
      date: args.date,
      minutes,
      kind: nature,
      slotId: args.slotId ?? '',
    })

    if (!r.ok) {
      switch (r.reason) {
        case 'VERROUILLE':
          throw new ErreurOutil('Ce mois est fermé : son CRA est envoyé ou validé.')
        case 'NON_AFFECTE':
          throw new ErreurOutil("Je ne suis pas affecté à cette prestation.")
        case 'CAPACITE':
          throw new ErreurOutil(
            `Capacité de la journée dépassée : ${jours(r.totalCentiemes)} j pour ${jours(r.capacityCentiemes)} j possibles.`,
          )
        case 'CHEVAUCHEMENT':
          throw new ErreurOutil('Une autre saisie de cette prestation commence déjà à cette heure ce jour-là.')
      }
    }

    rafraichir(`/saisie/${args.date.slice(0, 7)}`)
    return {
      enregistre: true,
      date: args.date,
      prestation: ligne.label,
      nature,
      minutes: r.minutes,
      jours: Math.round((r.minutes / ligne.minutesParJour) * 100) / 100,
      ...(r.warning && {
        alerteCapacite: `Journée chargée à ${jours(r.warning.totalCentiemes)} j pour ${jours(r.warning.capacityCentiemes)} j de capacité.`,
      }),
      ...(r.slotWarning && {
        alerteCreneau: `Le créneau « ${r.slotWarning.slotId} » n'est pas prévu par cette prestation.`,
      }),
    }
  },
}

const craAGenererSchema = z.object({ mois: MOIS })
const cra_a_generer = {
  name: 'cra_a_generer',
  title: 'CRA à générer',
  description:
    "Les CRA d'un mois qui ne sont pas encore partis : absents (jamais générés) ou en brouillon. Un par mission, ou un par prestation selon le réglage de la mission.",
  schema: craAGenererSchema,
  lecture: true,
  executer: async (userId: string, args: z.infer<typeof craAGenererSchema>) => ({
    mois: args.mois,
    cra: (await listCrasNonClotures(userId, args.mois)).map((c) => ({
      mission: c.missionLabel,
      client: c.clientName,
      prestation: c.prestationLabel,
      statut: c.status,
    })),
  }),
}

const listerCraSchema = z.object({
  etats: z
    .array(z.enum(ETATS_SUIVI as [EtatSuivi, ...EtatSuivi[]]))
    .optional()
    .describe('Filtre sur les états. Absent : brouillons, envoyés et refusés.'),
  mois: MOIS.optional(),
})
const lister_cra = {
  name: 'lister_cra',
  title: 'Lister mes CRA',
  description:
    'Liste les CRA avec leur état, le réalisé du mois prestation par prestation, la signature et le suivi de facture. Par défaut : ce qui demande encore un geste (brouillon, envoyé, refusé).',
  schema: listerCraSchema,
  lecture: true,
  executer: async (userId: string, args: z.infer<typeof listerCraSchema>) => {
    const cras = await listCrasSuivi(userId, {
      etats: args.etats ?? [...ETATS_PAR_DEFAUT],
      ...(args.mois !== undefined && { month: args.mois }),
    })
    return { cra: cras.map(vueCra) }
  },
}

const lireCraSchema = z.object({ craId: z.string().min(1) })
const lire_cra = {
  name: 'lire_cra',
  title: 'Lire un CRA',
  description: 'Le détail d’un CRA : état, réalisé, signature, facture.',
  schema: lireCraSchema,
  lecture: true,
  executer: async (userId: string, args: z.infer<typeof lireCraSchema>) => {
    try {
      return vueCra(await getCra(userId, args.craId))
    } catch {
      throw new ErreurOutil('CRA introuvable.')
    }
  },
}

const cra_en_souffrance = {
  name: 'cra_en_souffrance',
  title: 'CRA en souffrance',
  description:
    'Les CRA envoyés dont la signature ne reviendra pas seule : trois relances sans réponse, ou demande expirée.',
  schema: z.object({}),
  lecture: true,
  executer: async (userId: string) => ({ cra: (await listCrasEnSouffrance(userId)).map(vueCra) }),
}

const genererSchema = z.object({
  lineId: z
    .string()
    .min(1)
    .describe('Une prestation de la mission. Selon le réglage, le CRA couvre toute la mission ou cette seule prestation.'),
  mois: MOIS,
  previsionnel: z
    .enum(['VALIDER', 'SUPPRIMER'])
    .describe(
      'Le sort des jours encore prévisionnels du mois : VALIDER les passe en réalisé, SUPPRIMER les retire. Aucun défaut : demander à la personne.',
    ),
})
const generer_cra = {
  name: 'generer_cra',
  title: 'Générer un CRA',
  description:
    "Génère (ou régénère) le CRA brouillon d'un mois, après avoir réglé le sort de son prévisionnel. N'envoie rien au client : l'envoi se fait à l'écran.",
  schema: genererSchema,
  lecture: false,
  executer: async (userId: string, args: z.infer<typeof genererSchema>) => {
    const r = await genererCra(userId, {
      lineId: args.lineId,
      month: args.mois,
      previsionnel: args.previsionnel,
    })
    if (!r.ok) {
      switch (r.raison) {
        case 'NON_AFFECTE':
          throw new ErreurOutil("Je ne suis pas affecté à cette prestation.")
        case 'MOIS_FERME':
          throw new ErreurOutil(`Ce mois est fermé : son CRA est ${r.statut.toLowerCase()}.`)
        case 'AUTRE_PERIMETRE':
          throw new ErreurOutil(
            `Un autre CRA couvre déjà ces jours (${r.prestationLabel ?? 'toute la mission'}, ${r.statut.toLowerCase()}).`,
          )
      }
    }
    rafraichir(`/saisie/${args.mois}`, '/cra')
    return { ...vueCra(await getCra(userId, r.craId)), previsionnelTraite: r.previsionnelTraite }
  },
}

/** Une erreur dont le message est fait pour être lu par la personne. */
export class ErreurOutil extends Error {}

export const OUTILS: readonly OutilMcp[] = [
  lister_prestations,
  lire_saisies,
  saisir_temps,
  cra_a_generer,
  lister_cra,
  lire_cra,
  cra_en_souffrance,
  generer_cra,
] as unknown as readonly OutilMcp[]
