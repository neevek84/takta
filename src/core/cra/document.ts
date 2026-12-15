import type { DisplayUnit, TimeEntryKind } from '../types'
import { centiemesParFacteur, formatQuantity, type MinutesAuFacteur } from '../time/units'
import { frenchHolidays } from '../calendar/holidays-fr'
import {
  cumulerEngagements,
  detaillerEngagement,
  type EngagementDetaille,
} from '../engagement/compute'

export interface CraEmetteur {
  nom: string
  adresse: string
  siret: string
  email: string
}

export interface CraJour {
  /** 'YYYY-MM-DD' */
  date: string
  centiemes: number
  /**
   * Comment ce temps a été saisi, quand ce n'est pas une journée entière :
   * « ½ AM », « ½ PM » ou des heures, « 3h30 ».
   *
   * Absent d'une journée pleine, et des documents figés avant que ce champ
   * n'existe : un lecteur ne doit jamais le supposer présent.
   */
  saisie?: string
}

export interface CraLigne {
  label: string
  /** uniquement les jours servis, dans l'ordre chronologique */
  jours: CraJour[]
  /** le temps exact de la ligne, et aussi la somme des cellules ci-dessus */
  totalCentiemes: number
  /**
   * Où en est la prestation de son enveloppe vendue, **toutes périodes
   * confondues** — pas seulement le mois de ce document. C'est ce qui donne au
   * client la visibilité qu'un relevé mensuel ne peut pas donner.
   */
  engagement: EngagementDetaille
}

/**
 * Le document tel qu'il sera imprimé.
 *
 * **Aucun champ monétaire, et ce n'est pas négociable.** Le CRA atteste du
 * temps passé, pas d'une somme due. Un total en euros en ferait une
 * pré-facture, et ferait rentrer par la fenêtre la facturation qu'on a sortie
 * par la porte. L'information n'entre pas dans ce type : aucune mise en page
 * ne peut donc l'imprimer par accident.
 */
export interface CraDocument {
  emetteur: CraEmetteur
  clientNom: string
  missionLabel: string
  /** 'YYYY-MM' */
  mois: string
  /** 'juin 2026' */
  moisLibelle: string
  signataireNom: string
  signataireEmail: string
  lignes: CraLigne[]
  totalCentiemes: number
  /** toutes les dates du mois, servies ou non — c'est l'axe du tableau */
  joursDuMois: string[]
  /** les fériés français tombant dans le mois, en 'YYYY-MM-DD' */
  feries: string[]
  /**
   * L'engagement cumulé de la mission, sur **toutes** ses prestations — y
   * compris celles qui n'ont rien servi ce mois-ci et qui n'apparaissent donc
   * pas dans `lignes`. C'est bien l'état de la mission, pas celui de ce seul
   * document, et son titre doit le dire.
   */
  engagementMission: EngagementDetaille
}

export interface CraDocumentInput {
  emetteur: CraEmetteur
  clientNom: string
  missionLabel: string
  /** 'YYYY-MM' */
  mois: string
  signataireNom: string
  signataireEmail: string
  /** les prestations de la mission, dans l'ordre d'affichage voulu */
  lignes: ReadonlyArray<{
    id: string
    label: string
    soldCentiemes: number
    displayUnit: DisplayUnit
  }>
  /**
   * Les mois dont le CRA est **validé** par le client, en 'YYYY-MM'. Tout le
   * réalisé qui n'y tombe pas est « en validation » — le mois du présent
   * document compris, puisque son CRA n'est pas encore validé quand on le
   * compose.
   */
  moisValides: ReadonlyArray<string>
  /**
   * Les saisies, chacune portant **son** facteur de conversion. Il n'y a
   * volontairement pas de facteur global dans cette entrée : le gel du facteur
   * se casse en lecture, et un document qui recalculerait les journées depuis
   * le réglage courant ferait changer un CRA validé sans qu'aucune donnée
   * n'ait bougé.
   */
  entries: ReadonlyArray<{
    lineId: string
    /** 'YYYY-MM-DD' */
    date: string
    minutes: number
    /** facteur figé à l'écriture de la saisie */
    minutesParJour: number
    /** début et fin du bloc, minutes depuis minuit, figés eux aussi */
    startMinute: number
    endMinute: number
    kind: TimeEntryKind
  }>
}

/**
 * Les fériés d'un mois. Deux millésimes ne sont jamais interrogés : un mois
 * appartient à une seule année.
 */
export function feriesDuMois(mois: string): string[] {
  const annee = Number(mois.slice(0, 4))
  return frenchHolidays(annee)
    .filter((f) => f.date.slice(0, 7) === mois)
    .map((f) => f.date)
}

const MOIS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
]

const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.']

export function libelleMois(mois: string): string {
  const [annee, numero] = mois.split('-').map(Number) as [number, number]
  return `${MOIS[numero - 1]} ${annee}`
}

export function joursDuMois(mois: string): string[] {
  const [annee, numero] = mois.split('-').map(Number) as [number, number]
  // Le jour 0 du mois suivant est le dernier jour de celui-ci.
  const dernier = new Date(Date.UTC(annee, numero, 0)).getUTCDate()
  return Array.from(
    { length: dernier },
    (_, i) => `${mois}-${String(i + 1).padStart(2, '0')}`,
  )
}

/** Tout est calculé en UTC : le document ne doit pas changer selon le fuseau du serveur. */
export function libelleJour(date: string): string {
  const jour = new Date(`${date}T00:00:00.000Z`).getUTCDay()
  return `${JOURS[jour]} ${date.slice(8, 10)}`
}

/**
 * Centièmes de jour vers une quantité française à deux décimales, sans
 * séparateur de milliers.
 *
 * Homonyme volontaire du `formatJours` de `time/units`, mais pas le même
 * contrat : celui de l'écran laisse la cellule vide à zéro et rogne les
 * décimales inutiles, quand un tableau destiné à être additionné à la main par
 * le client veut deux décimales, toujours.
 */
export function formatJours(centiemes: number): string {
  return (centiemes / 100).toFixed(2).replace('.', ',')
}

/**
 * La même quantité, sans les zéros qui n'apprennent rien : « 1 » et non
 * « 1,00 », « 0,5 » et non « 0,50 », « 0,25 » tel quel. C'est ce que le PDF
 * imprime : sur trente cases, « ,00 » répété est du bruit qui cache les
 * demi-journées.
 */
export function formatJoursCourt(centiemes: number): string {
  return formatJours(centiemes).replace(/,?0+$/, '')
}

/** Une saisie réalisée, telle qu'une cellule du tableau la reçoit. */
interface SaisieDeCellule extends MinutesAuFacteur {
  startMinute: number
  endMinute: number
}

/** Midi : même frontière que le planning et le calendrier. */
const MIDI = 12 * 60

/**
 * Comment une cellule a été saisie, ou `undefined` pour une journée entière.
 *
 * Une prestation vendue à l'heure dit toujours ses heures. Ailleurs, une
 * demi-journée ne se dit « AM » ou « PM » que si **toutes** ses saisies sont
 * du même côté de midi ; un bloc de nuit n'est d'aucun côté.
 */
function libelleSaisie(
  saisies: readonly SaisieDeCellule[],
  displayUnit: DisplayUnit,
): string | undefined {
  const minutes = saisies.reduce((somme, s) => somme + s.minutes, 0)
  const heures = formatQuantity(minutes, 'HEURE', 0)
  if (displayUnit === 'HEURE') return heures

  const parts = saisies.reduce((somme, s) => somme + s.minutes / s.minutesParJour, 0)
  if (parts === 1) return undefined
  if (parts === 0.5 && saisies.every((s) => s.endMinute > s.startMinute)) {
    if (saisies.every((s) => s.startMinute < MIDI)) return '½ AM'
    if (saisies.every((s) => s.startMinute >= MIDI)) return '½ PM'
  }
  return heures
}

/**
 * Répartit le total d'une ligne entre ses cellules, au centième.
 *
 * Deux exigences se contredisent dès qu'une saisie ne tombe pas juste : le
 * total doit être le temps réellement passé, et le client qui additionne les
 * cases doit retrouver ce total. Arrondir chaque case séparément sacrifiait la
 * première — 12 heures en cinq fois s'imprimaient « 1,51 » en tête et « 1,50 »
 * dans l'engagement, sur la même page. On arrondit donc tout vers le bas, puis
 * on rend les centièmes manquants aux cases qui en ont perdu le plus. Quand
 * les arrondis tombent d'accord, chaque case garde sa valeur habituelle.
 */
function repartirCentiemes(
  cellules: ReadonlyArray<readonly MinutesAuFacteur[]>,
  total: number,
): number[] {
  const exacts = cellules.map((saisies) =>
    saisies.reduce(
      (somme, s) => (s.minutesParJour <= 0 ? somme : somme + (s.minutes / s.minutesParJour) * 100),
      0,
    ),
  )
  // Le millionième de centième absorbe le bruit des flottants : sans lui, 100
  // pourrait valoir 99,999… et perdre un centième entier.
  const parts = exacts.map((exact) => Math.floor(exact + 1e-6))
  const restes = exacts.map((exact, i) => Math.round((exact - parts[i]!) * 1e6))
  let ecart = total - parts.reduce((somme, p) => somme + p, 0)

  const ordre = restes.map((_, i) => i).sort((a, b) => restes[b]! - restes[a]! || a - b)
  for (let rang = 0; ecart > 0 && ordre.length > 0; rang++, ecart--) {
    parts[ordre[rang % ordre.length]!]! += 1
  }
  // Plusieurs facteurs dans une même case peuvent arrondir le total sous la
  // somme des planchers : on reprend alors là où le reste est le plus faible.
  for (const i of [...ordre].reverse()) {
    if (ecart >= 0) break
    if (parts[i]! <= 0) continue
    parts[i]! -= 1
    ecart++
  }
  return parts
}

/** Les trois seaux d'engagement d'une prestation, avant conversion. */
interface SeauxDEngagement {
  valide: MinutesAuFacteur[]
  enValidation: MinutesAuFacteur[]
  planifie: MinutesAuFacteur[]
}

export function buildCraDocument(input: CraDocumentInput): CraDocument {
  const idsConnus = new Set(input.lignes.map((l) => l.id))
  const moisValides = new Set(input.moisValides)

  // (ligne, jour) -> les saisies de la cellule, chacune avec son facteur
  const cellules = new Map<string, SaisieDeCellule[]>()
  // ligne -> ses saisies de toutes les périodes, rangées par état
  const seaux = new Map<string, SeauxDEngagement>()
  for (const ligne of input.lignes) {
    seaux.set(ligne.id, { valide: [], enValidation: [], planifie: [] })
  }

  for (const saisie of input.entries) {
    if (!idsConnus.has(saisie.lineId)) continue
    const quantite = { minutes: saisie.minutes, minutesParJour: saisie.minutesParJour }
    const seau = seaux.get(saisie.lineId) as SeauxDEngagement

    // L'engagement porte sur **toute** la durée de la prestation : le borner
    // au mois affiché donnerait un reste à consommer faux dès le deuxième
    // mois de la mission.
    if (saisie.kind === 'PREVISIONNEL') seau.planifie.push(quantite)
    else if (moisValides.has(saisie.date.slice(0, 7))) seau.valide.push(quantite)
    else seau.enValidation.push(quantite)

    // Le tableau du mois, lui, n'imprime que le réalisé de ce mois-ci.
    if (saisie.kind !== 'REALISE') continue
    if (saisie.date.slice(0, 7) !== input.mois) continue

    const cle = `${saisie.lineId}|${saisie.date}`
    const deLaCellule = cellules.get(cle) ?? []
    deLaCellule.push({
      ...quantite,
      startMinute: saisie.startMinute,
      endMinute: saisie.endMinute,
    })
    cellules.set(cle, deLaCellule)
  }

  const engagements = new Map<string, EngagementDetaille>(
    input.lignes.map((ligne) => {
      const seau = seaux.get(ligne.id) as SeauxDEngagement
      return [
        ligne.id,
        detaillerEngagement({
          venduCentiemes: ligne.soldCentiemes,
          valideCentiemes: centiemesParFacteur(seau.valide),
          enValidationCentiemes: centiemesParFacteur(seau.enValidation),
          planifieCentiemes: centiemesParFacteur(seau.planifie),
        }),
      ]
    }),
  )

  const dates = joursDuMois(input.mois)
  const lignes: CraLigne[] = []

  for (const ligne of input.lignes) {
    const servies = dates.flatMap((date) => {
      const saisies = cellules.get(`${ligne.id}|${date}`)
      return saisies === undefined ? [] : [{ date, saisies }]
    })
    // Point de passage unique du domaine : « cumuler les minutes, convertir
    // une fois », groupe de facteur par groupe de facteur, et sur **toute** la
    // ligne : c'est ce que fait l'engagement imprimé plus bas sur la page.
    const total = centiemesParFacteur(servies.flatMap((c) => c.saisies))
    const parts = repartirCentiemes(servies.map((c) => c.saisies), total)

    const jours: CraJour[] = []
    servies.forEach(({ date, saisies }, i) => {
      const centiemes = parts[i]!
      if (centiemes === 0) return
      const saisie = libelleSaisie(saisies, ligne.displayUnit)
      jours.push({ date, centiemes, ...(saisie !== undefined && { saisie }) })
    })

    if (jours.length === 0) continue
    lignes.push({
      label: ligne.label,
      jours,
      totalCentiemes: total,
      engagement: engagements.get(ligne.id) as EngagementDetaille,
    })
  }

  return {
    emetteur: input.emetteur,
    clientNom: input.clientNom,
    missionLabel: input.missionLabel,
    mois: input.mois,
    moisLibelle: libelleMois(input.mois),
    signataireNom: input.signataireNom,
    signataireEmail: input.signataireEmail,
    lignes,
    totalCentiemes: lignes.reduce((somme, l) => somme + l.totalCentiemes, 0),
    joursDuMois: dates,
    feries: feriesDuMois(input.mois),
    // Sur **toutes** les prestations, servies ce mois-ci ou non : une mission
    // dont une ligne a dormi ce mois-ci n'en a pas moins vendu ses jours.
    engagementMission: cumulerEngagements([...engagements.values()]),
  }
}
