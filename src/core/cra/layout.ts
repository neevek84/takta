import {
  A4_PAYSAGE_HEIGHT_PT,
  A4_PAYSAGE_WIDTH_PT,
  largeurApprox,
  type PdfLine,
  type PdfPage,
  type PdfRect,
  type PdfText,
} from '../pdf/writer'
import { THEME_ATELIER_CLAIR } from '../theme/tokens'
import type { EngagementDetaille } from '../engagement/compute'
import { formatJoursCourt, type CraDocument, type CraLigne } from './document'
import {
  ANCRE_DATE,
  ANCRE_SIGNATURE,
  TAILLE_CHAMP_DATE,
  TAILLE_CHAMP_SIGNATURE,
} from './signature-zones'

/**
 * La mise en page du CRA : **A4 couché**, le mois d'un seul tenant.
 *
 * Le format n'est pas un goût. Trente-et-une colonnes de jours dans 515 points
 * de large donnent une case de 13 points, où aucun nombre ne tient ; les 630
 * points du paysage en donnent une de 20, où « 0,25 » tient. Tout le reste de
 * ce fichier découle de là.
 *
 * Les coordonnées y sont comptées **depuis le haut**, comme on lit une page,
 * et retournées une seule fois au moment de poser l'objet — voir `texte` et
 * `pave`. L'origine PDF est en bas à gauche, et laisser cette inversion se
 * propager dans quarante calculs est le plus sûr moyen de décaler un
 * calendrier d'une case sans le voir.
 */

/**
 * Les couleurs du papier sont celles du thème Atelier clair, figées : un PDF
 * ne suit pas le thème de l'écran de celui qui l'exporte, et un CRA imprimé
 * en sombre serait illisible.
 */
const T = THEME_ATELIER_CLAIR

/** Les quantités imprimées : « 1 », « 0,5 », jamais « 1,00 ». */
const formatJours = formatJoursCourt

export const MARGE = 40
const LARGEUR = A4_PAYSAGE_WIDTH_PT
const HAUTEUR = A4_PAYSAGE_HEIGHT_PT
const DROITE = LARGEUR - MARGE

/**
 * Au-delà, la bande et le bloc d'engagement ne tiennent plus en hauteur : on
 * ouvre une page. Six lignes mènent le bas du bloc à 530 points sur 555
 * disponibles ; une septième le pousserait sous le pied de page.
 */
export const LIGNES_PAR_PAGE = 6

// --- La bande des jours ----------------------------------------------------
const X_BANDE = 172
const X_TOTAL_MOIS = 165
const LARGEUR_CASE = (DROITE - X_BANDE) / 31
const GOUTTIERE = 0.8
const HAUTEUR_CASE = 19
const PAS_LIGNE = 22
const Y_NUMEROS = 168
const Y_PREMIERE_LIGNE = Y_NUMEROS + 8
/** L'écart entre deux traits de hachure des jours non ouvrés. */
const PAS_HACHURE = 4

// --- Le bloc d'engagement --------------------------------------------------
const X_PISTE = 172
const LARGEUR_PISTE = 350
const PAS_ENGAGEMENT = 26
const HAUTEUR_PISTE = 11
/** Ce que le bloc occupe au minimum, pour que le pavé de signature tienne. */
const HAUTEUR_BLOC_MINIMUM = 200

// --- La colonne de droite --------------------------------------------------
const X_DROITE = 560
const LARGEUR_DROITE = DROITE - X_DROITE

const Y_PIED = HAUTEUR - 40

const JOURS_INITIALE = ['D', 'L', 'M', 'M', 'J', 'V', 'S']

/** Le motif de tiret du prévisionnel, partout le même. */
const TIRET_PREVU: readonly [number, number] = [2.4, 1.8]

/**
 * Une page en cours de composition, en coordonnées « depuis le haut ».
 *
 * Les trois listes se remplissent dans n'importe quel ordre : c'est
 * `renderPdf` qui garantit que les aplats passent sous les traits et les
 * textes, pas l'ordre des appels ici.
 */
class Feuille {
  readonly texts: PdfText[] = []
  readonly lines: PdfLine[] = []
  readonly rects: PdfRect[] = []

  texte(
    x: number,
    yHaut: number,
    text: string,
    options: { size?: number; bold?: boolean; color?: string; invisible?: boolean } = {},
  ): void {
    if (text === '') return
    this.texts.push({
      x,
      y: HAUTEUR - yHaut,
      size: options.size ?? 8,
      text,
      ...(options.bold === true ? { bold: true } : {}),
      ...(options.invisible === true ? { invisible: true } : {}),
      color: options.color ?? T.ink,
    })
  }

  /**
   * Une ancre : posée à un point précis, jamais peinte.
   *
   * `yHaut` désigne le **bas** du champ qu'elle marque, parce que c'est
   * l'origine que les coordonnées PDF utilisent et que `zonesSignature` rend
   * telle quelle. Le texte n'a ni taille lisible ni couleur : il n'est pas là
   * pour être vu.
   */
  ancre(x: number, yHaut: number, text: string): void {
    this.texte(x, yHaut, text, { size: 1, invisible: true })
  }

  /** Le même texte, aligné sur son bord droit. */
  texteADroite(
    xDroite: number,
    yHaut: number,
    text: string,
    options: { size?: number; bold?: boolean; color?: string } = {},
  ): void {
    this.texte(xDroite - largeurApprox(text, options.size ?? 8), yHaut, text, options)
  }

  /** Le même texte, centré sur `xCentre`. */
  texteCentre(
    xCentre: number,
    yHaut: number,
    text: string,
    options: { size?: number; bold?: boolean; color?: string } = {},
  ): void {
    this.texte(xCentre - largeurApprox(text, options.size ?? 8) / 2, yHaut, text, options)
  }

  pave(
    x: number,
    yHaut: number,
    w: number,
    h: number,
    options: Omit<PdfRect, 'x' | 'y' | 'w' | 'h'>,
  ): void {
    if (w <= 0 || h <= 0) return
    this.rects.push({ x, y: HAUTEUR - yHaut - h, w, h, ...options })
  }

  filet(x1: number, yHaut: number, x2: number, options: Partial<PdfLine> = {}): void {
    this.lines.push({
      x1,
      y1: HAUTEUR - yHaut,
      x2,
      y2: HAUTEUR - yHaut,
      thickness: options.thickness ?? 0.6,
      color: options.color ?? T.rule,
    })
  }

  /** Un trait quelconque, d'un point à un autre. */
  trait(
    x1: number,
    yHaut1: number,
    x2: number,
    yHaut2: number,
    options: Partial<Pick<PdfLine, 'thickness' | 'color' | 'dash'>> = {},
  ): void {
    this.lines.push({
      x1,
      y1: HAUTEUR - yHaut1,
      x2,
      y2: HAUTEUR - yHaut2,
      thickness: options.thickness ?? 0.6,
      color: options.color ?? T.rule,
      ...(options.dash === undefined ? {} : { dash: options.dash }),
    })
  }

  /**
   * Des hachures à 45°, coupées au rectangle donné.
   *
   * Le format n'a pas de découpe : chaque trait est calculé pour s'arrêter au
   * bord. Une hachure dit « jour non ouvré » sans dépendre de la teinte, sur
   * une photocopie comme à l'écran.
   */
  hachurer(x: number, yHaut: number, w: number, h: number, color: string): void {
    for (let k = -h; k < w; k += PAS_HACHURE) {
      // Le trait part du bas, en (k, h), et monte vers la droite.
      const t0 = Math.max(0, -k)
      const t1 = Math.min(h, w - k)
      if (t1 <= t0) continue
      this.trait(x + k + t0, yHaut + h - t0, x + k + t1, yHaut + h - t1, {
        thickness: 0.35,
        color,
      })
    }
  }

  page(): PdfPage {
    return {
      texts: this.texts,
      lines: this.lines,
      rects: this.rects,
      width: LARGEUR,
      height: HAUTEUR,
    }
  }
}

function tronquer(texte: string, largeurMax: number, size: number): string {
  if (largeurApprox(texte, size) <= largeurMax) return texte
  let coupe = texte
  while (coupe.length > 1 && largeurApprox(`${coupe}…`, size) > largeurMax) {
    coupe = coupe.slice(0, -1)
  }
  return `${coupe.trimEnd()}…`
}

/**
 * « ½ AM » et « ½ PM » font 2,612 cadratins en Helvetica, un tiers de plus que
 * ce que `largeurApprox` en dit : dans une case de 18 points, l'écart suffit à
 * coller le texte au bord.
 */
function largeurSaisie(saisie: string, size: number): number {
  return saisie.startsWith('½') ? 2.612 * size : largeurApprox(saisie, size)
}

/** 0 = dimanche, comme `Date#getUTCDay`. Tout est calculé en UTC. */
function jourDeLaSemaine(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay()
}

function estWeekEnd(date: string): boolean {
  const jour = jourDeLaSemaine(date)
  return jour === 0 || jour === 6
}

export function layoutCraDocument(doc: CraDocument): PdfPage[] {
  const paquets: CraLigne[][] = []
  for (let i = 0; i < doc.lignes.length; i += LIGNES_PAR_PAGE) {
    paquets.push(doc.lignes.slice(i, i + LIGNES_PAR_PAGE))
  }
  if (paquets.length === 0) paquets.push([])

  return paquets.map((paquet, index) =>
    composerPage(doc, paquet, index + 1, paquets.length, index === paquets.length - 1),
  )
}

function composerPage(
  doc: CraDocument,
  lignes: CraLigne[],
  numero: number,
  total: number,
  derniere: boolean,
): PdfPage {
  const f = new Feuille()

  entete(f, doc)
  const basBande = bandeDesJours(f, doc, lignes)
  const yEngagement = basBande + 32
  const basBloc = engagementParPrestation(f, lignes, yEngagement)

  // La signature ne paraît qu'une fois : un document qu'on peut signer deux
  // fois est un document qui sera signé deux fois.
  if (derniere) paveDeSignature(f, doc, yEngagement, basBloc)

  pied(f, numero, total)
  return f.page()
}

/** « novembre 2026 » → « Novembre 2026 » : c'est un titre. */
function majuscule(texte: string): string {
  return texte.charAt(0).toUpperCase() + texte.slice(1)
}

/** Un intitulé de colonne, en petites capitales grasses. */
function intitule(f: Feuille, x: number, yHaut: number, texte: string): void {
  f.texte(x, yHaut, texte, { size: 7, bold: true, color: T.muted })
}

function entete(f: Feuille, doc: CraDocument): void {
  // Pas d'aplat de couleur en tête : un bandeau plein se photocopie mal et
  // mange de l'encre. Le titre en grand et un filet appuyé suffisent.
  f.texte(MARGE, 36, 'COMPTE RENDU D’ACTIVITÉ', { size: 7.5, bold: true, color: T.accent })
  f.texte(MARGE, 60, majuscule(doc.moisLibelle), { size: 22, bold: true })
  f.texteADroite(DROITE, 46, tronquer(doc.clientNom, 300, 11), { size: 11, bold: true })
  f.texteADroite(DROITE, 60, tronquer(`Mission ${doc.missionLabel}`, 300, 8.5), {
    size: 8.5,
    color: T.muted,
  })
  f.filet(MARGE, 72, DROITE, { thickness: 1.2, color: T.ink })

  // « Temps de travail » ne s'écrit nulle part sur ce document : le mot
  // appartient au droit du travail, et rien n'oblige un compte rendu de
  // prestation à le prêter à une requalification.
  intitule(f, MARGE, 92, 'TOTAL DU MOIS')
  const totalDuMois = formatJours(doc.totalCentiemes)
  f.texte(MARGE, 118, totalDuMois, { size: 24, bold: true })
  f.texte(MARGE + largeurApprox(totalDuMois, 24) + 4, 118, 'j', { size: 12, color: T.muted })
  f.texte(MARGE, 131, `sur ${doc.lignes.length} prestation${doc.lignes.length > 1 ? 's' : ''}`, {
    size: 8,
    color: T.muted,
  })

  // L'engagement de la mission, en tête : c'est le chiffre qui décide d'un
  // avenant, il ne doit pas se chercher au bas de la page.
  const e = doc.engagementMission
  intitule(f, 250, 92, 'ENGAGEMENT')
  const consomme = formatJours(e.consommeCentiemes)
  f.texte(250, 118, consomme, { size: 24, bold: true })
  f.texte(250 + largeurApprox(consomme, 24) + 4, 118, `/ ${formatJours(e.venduCentiemes)} j`, {
    size: 12,
    color: T.muted,
  })
  const enAlerte = e.depassementCentiemes > 0
  f.texte(
    250,
    131,
    enAlerte
      ? `dépassement de ${formatJours(e.depassementCentiemes)} j`
      : `${formatJours(e.resteCentiemes)} j restants`,
    { size: 8, bold: enAlerte, color: enAlerte ? T.dangerInk : T.muted },
  )

  intitule(f, 460, 92, 'PRESTATAIRE')
  f.texte(460, 105, tronquer(doc.emetteur.nom, 165, 9.5), { size: 9.5, bold: true })
  f.texte(460, 117, tronquer(doc.emetteur.adresse, 165, 8), { size: 8, color: T.muted })
  const identifiants = [doc.emetteur.siret, doc.emetteur.email].filter((v) => v !== '').join(' · ')
  f.texte(460, 129, tronquer(identifiants, 165, 8), { size: 8, color: T.muted })

  intitule(f, 640, 92, 'CLIENT')
  f.texte(640, 105, tronquer(doc.clientNom, DROITE - 640, 9.5), { size: 9.5, bold: true })
  f.texte(640, 117, tronquer(`Mission : ${doc.missionLabel}`, DROITE - 640, 8), {
    size: 8,
    color: T.muted,
  })
  f.texte(640, 129, tronquer(`Signataire : ${doc.signataireNom}`, DROITE - 640, 8), {
    size: 8,
    color: T.muted,
  })
}

/** Dessine la bande et rend l'ordonnée de sa légende. */
function bandeDesJours(f: Feuille, doc: CraDocument, lignes: CraLigne[]): number {
  f.texte(MARGE, 152, 'Détail jour par jour', { size: 9.5, bold: true })

  const nombreDeLignes = Math.max(lignes.length, 1)
  const basDesCases = Y_PREMIERE_LIGNE + (nombreDeLignes - 1) * PAS_LIGNE + HAUTEUR_CASE

  const feries = new Set(doc.feries)
  const xCase = (rang: number): number => X_BANDE + rang * LARGEUR_CASE

  // Les jours non ouvrés, hachurés sur toute la hauteur de la bande : la
  // semaine se lit sans un trait de plus, et sans compter sur la teinte.
  doc.joursDuMois.forEach((date, rang) => {
    const ferie = feries.has(date)
    if (!ferie && !estWeekEnd(date)) return
    const yHaut = Y_NUMEROS - 18
    const h = basDesCases - yHaut
    f.pave(xCase(rang), yHaut, LARGEUR_CASE, h, { fill: ferie ? T.offStrong : T.off })
    f.hachurer(xCase(rang), yHaut, LARGEUR_CASE, h, T.rule)
  })

  f.texteADroite(X_TOTAL_MOIS, Y_NUMEROS, 'MOIS', { size: 6.5, bold: true, color: T.muted })
  doc.joursDuMois.forEach((date, rang) => {
    const centre = xCase(rang) + LARGEUR_CASE / 2
    const chome = estWeekEnd(date) || feries.has(date)
    f.texteCentre(centre, Y_NUMEROS - 9, JOURS_INITIALE[jourDeLaSemaine(date)] as string, {
      size: 6,
      color: T.muted,
    })
    f.texteCentre(centre, Y_NUMEROS, String(Number(date.slice(8, 10))), {
      size: 7,
      bold: !chome,
      color: chome ? T.muted : T.ink,
    })
  })

  if (lignes.length === 0) {
    f.texte(X_BANDE, Y_PREMIERE_LIGNE + 13, 'Aucun temps réalisé n’a été saisi sur ce mois.', {
      size: 9,
      color: T.muted,
    })
    return basDesCases + 12
  }

  lignes.forEach((ligne, rangLigne) => {
    const y = Y_PREMIERE_LIGNE + rangLigne * PAS_LIGNE
    f.texte(MARGE, y + 13, tronquer(ligne.label, X_TOTAL_MOIS - MARGE - 34, 8.5), {
      size: 8.5,
      bold: true,
    })
    f.texteADroite(X_TOTAL_MOIS, y + 13, formatJours(ligne.totalCentiemes), {
      size: 8.5,
      bold: true,
    })

    const parJour = new Map(ligne.jours.map((j) => [j.date, j]))
    doc.joursDuMois.forEach((date, rang) => {
      const jour = parJour.get(date)
      const centiemes = jour?.centiemes
      // Une case vide ne se dessine pas : trente cadres vides disaient
      // « rien » trente fois, et noyaient les jours servis.
      if (centiemes === undefined) return
      const x = xCase(rang) + GOUTTIERE
      const w = LARGEUR_CASE - GOUTTIERE * 2
      f.pave(x, y, w, HAUTEUR_CASE, {
        fill: T.success,
        stroke: T.successEdge,
        thickness: 0.5,
        radius: 2,
      })
      // La quantité en jours reste ce que le client additionne ; la façon
      // dont elle a été saisie se lit dessous, quand ce n'est pas une
      // journée entière.
      const saisie = jour?.saisie
      f.texteCentre(x + w / 2, y + (saisie === undefined ? 12.5 : 9), formatJours(centiemes), {
        size: 7,
        bold: true,
        color: T.successInk,
      })
      if (saisie !== undefined) {
        f.texte(x + (w - largeurSaisie(saisie, 5.5)) / 2, y + 16, saisie, {
          size: 5.5,
          color: T.successInk,
        })
      }
    })
  })

  f.filet(MARGE, basDesCases + 4, DROITE)
  f.texte(MARGE, basDesCases + 15, 'Quantités en jours · 1 = journée, 0,5 = demi-journée', {
    size: 7,
    color: T.muted,
  })
  f.texte(260, basDesCases + 15, 'Hachures : jour non ouvré', { size: 7, color: T.muted })
  return basDesCases + 15
}

/**
 * Les segments d'une piste d'engagement, cernée d'un trait.
 *
 * La piste tient tout ce qui est consommé : sans dépassement, son bout est le
 * vendu ; avec, elle s'allonge et un repère vertical marque où le vendu
 * s'arrête. Le dépassement se lit alors à l'œil — ce qui dépasse du repère —
 * et se dit aussi en toutes lettres sous la piste.
 */
function piste(f: Feuille, x: number, yHaut: number, largeur: number, e: EngagementDetaille): void {
  f.pave(x, yHaut, largeur, HAUTEUR_PISTE, { fill: T.off, radius: 2 })
  const echelle = Math.max(e.venduCentiemes, e.consommeCentiemes)
  if (echelle > 0) {
    const points = (centiemes: number): number => (centiemes / echelle) * largeur
    let curseur = x
    let reste = largeur

    const segment = (centiemes: number, fill: string): { x: number; w: number } => {
      const w = Math.max(0, Math.min(points(centiemes), reste))
      if (w > 0) f.pave(curseur, yHaut, w, HAUTEUR_PISTE, { fill })
      const pose = { x: curseur, w }
      curseur += w
      reste -= w
      return pose
    }

    segment(e.valideCentiemes, T.accentDark)
    segment(e.enValidationCentiemes, T.saisie)
    const planifie = segment(e.planifieCentiemes, T.prevu)

    // Le prévisionnel porte sa teinte **et** son tireté : deux aplats seuls
    // ne se distingueraient pas en vision monochrome, ni sur une photocopie.
    if (planifie.w > 1) {
      f.pave(planifie.x + 0.4, yHaut + 0.4, planifie.w - 0.8, HAUTEUR_PISTE - 0.8, {
        stroke: T.prevuEdge,
        thickness: 0.8,
        dash: TIRET_PREVU,
      })
    }

    if (e.depassementCentiemes > 0 && e.venduCentiemes > 0) {
      const xVendu = x + points(e.venduCentiemes)
      f.trait(xVendu, yHaut - 2.5, xVendu, yHaut + HAUTEUR_PISTE + 2.5, {
        thickness: 1.6,
        color: T.dangerInk,
      })
    }
  }
  f.pave(x, yHaut, largeur, HAUTEUR_PISTE, { stroke: T.ink, thickness: 0.6, radius: 2 })
}

function phraseDEngagement(e: EngagementDetaille): { avant: string; fin: string; alerte: boolean } {
  return {
    avant:
      `${formatJours(e.valideCentiemes)} validés · ` +
      `${formatJours(e.enValidationCentiemes)} en validation · ` +
      `${formatJours(e.planifieCentiemes)} planifiés`,
    fin:
      e.depassementCentiemes > 0
        ? `dépassement de ${formatJours(e.depassementCentiemes)} j`
        : `${formatJours(e.resteCentiemes)} restants`,
    alerte: e.depassementCentiemes > 0,
  }
}

/** Dessine le bloc par prestation et rend l'ordonnée de son bas. */
function engagementParPrestation(f: Feuille, lignes: CraLigne[], yHaut: number): number {
  const basBloc = yHaut + Math.max(44 + lignes.length * PAS_ENGAGEMENT, HAUTEUR_BLOC_MINIMUM)
  if (lignes.length === 0) return basBloc

  f.texte(MARGE, yHaut, 'Engagement par prestation, toutes périodes', { size: 9.5, bold: true })

  const legende: ReadonlyArray<[string, string, boolean]> = [
    ['Validé', T.accentDark, false],
    ['En validation', T.saisie, false],
    ['Planifié', T.prevu, true],
    ['Restant', T.off, false],
  ]
  let x = MARGE
  for (const [nom, fond, tirete] of legende) {
    f.pave(x, yHaut + 8, 12, 8, {
      fill: fond,
      radius: 1.5,
      ...(tirete
        ? { stroke: T.prevuEdge, thickness: 0.7, dash: TIRET_PREVU }
        : { stroke: T.ink, thickness: 0.4 }),
    })
    f.texte(x + 16, yHaut + 15, nom, { size: 7.5, color: T.muted })
    x += 16 + largeurApprox(nom, 7.5) + 16
  }
  // Le repère du vendu : un trait, comme sur les pistes.
  f.trait(x + 5, yHaut + 6, x + 5, yHaut + 18, { thickness: 1.6, color: T.dangerInk })
  f.texte(x + 11, yHaut + 15, 'Vendu, en cas de dépassement', { size: 7.5, color: T.muted })

  f.texte(MARGE, yHaut + 29, '« En validation » : les jours de ce CRA, soumis à votre signature.', {
    size: 7,
    color: T.muted,
  })

  lignes.forEach((ligne, rang) => {
    const y = yHaut + 52 + rang * PAS_ENGAGEMENT
    f.texte(MARGE, y, tronquer(ligne.label, X_PISTE - MARGE - 12, 9), { size: 9, bold: true })
    f.texte(MARGE, y + 11, `${formatJours(ligne.engagement.venduCentiemes)} j vendus`, {
      size: 7,
      color: T.muted,
    })

    piste(f, X_PISTE, y - 8, LARGEUR_PISTE, ligne.engagement)

    // Le détail à gauche, le solde calé sur le bout de la piste : il se lit
    // en colonne d'une prestation à l'autre plutôt qu'au fil de la phrase.
    const phrase = phraseDEngagement(ligne.engagement)
    f.texte(X_PISTE, y + 12, phrase.avant, { size: 7, color: T.muted })
    f.texteADroite(X_PISTE + LARGEUR_PISTE, y + 12, phrase.fin, {
      size: 7,
      bold: phrase.alerte,
      color: phrase.alerte ? T.dangerInk : T.muted,
    })
  })

  return basBloc
}

/**
 * Le pavé de signature, seul dans la colonne de droite : l'engagement de la
 * mission est monté en tête, et le pavé y gagne toute la hauteur du bloc.
 */
function paveDeSignature(f: Feuille, doc: CraDocument, yHaut: number, basBloc: number): void {
  f.texte(X_DROITE, yHaut, 'Bon pour accord du client', { size: 9.5, bold: true })

  const yPave = yHaut + 10
  const hauteurPave = basBloc - yPave
  f.pave(X_DROITE, yPave, LARGEUR_DROITE, hauteurPave, {
    fill: T.surface,
    stroke: T.ink,
    thickness: 0.8,
    radius: 4,
  })

  const xLibelle = X_DROITE + 12
  const xChamp = X_DROITE + 72
  const finChamp = DROITE - 12
  const pointille: readonly [number, number] = [1, 1.6]

  f.texte(xLibelle, yPave + 22, 'NOM', { size: 6.5, bold: true, color: T.muted })
  f.texte(xChamp, yPave + 22, tronquer(doc.signataireNom, finChamp - xChamp, 9), { size: 9 })
  f.texte(xChamp, yPave + 33, tronquer(doc.signataireEmail, finChamp - xChamp, 7.5), {
    size: 7.5,
    color: T.muted,
  })

  // Les deux ancres, au ras du bas de leur champ, sur la ligne pointillée où
  // l'on signe. Elles ne se voient pas et ne se lisent qu'à l'extraction :
  // c'est ce qui permet à un outil de signature de trouver l'emplacement sans
  // que rien ne s'ajoute à ce que le client lit. `zonesSignature` rend leur
  // position telle quelle — une seule vérité pour le dessin et les
  // coordonnées.
  const yDate = yPave + 52 + TAILLE_CHAMP_DATE.hauteur
  f.texte(xLibelle, yDate, 'DATE', { size: 6.5, bold: true, color: T.muted })
  f.trait(xChamp, yDate + 1, finChamp, yDate + 1, { thickness: 0.6, color: T.muted, dash: pointille })
  f.ancre(xChamp, yDate, ANCRE_DATE)

  const ySignature = Math.max(yDate + 20 + TAILLE_CHAMP_SIGNATURE.hauteur, basBloc - 14)
  f.texte(xLibelle, yDate + 20, 'SIGNATURE', { size: 6.5, bold: true, color: T.muted })
  f.trait(xChamp, ySignature + 1, finChamp, ySignature + 1, {
    thickness: 0.6,
    color: T.muted,
    dash: pointille,
  })
  f.ancre(xChamp, ySignature, ANCRE_SIGNATURE)
}

function pied(f: Feuille, numero: number, total: number): void {
  f.filet(MARGE, Y_PIED, DROITE)
  f.texte(MARGE, Y_PIED + 12, 'Document attestant du temps passé', {
    size: 7.5,
    color: T.muted,
  })
  f.texteADroite(DROITE, Y_PIED + 12, `Page ${numero} / ${total}`, { size: 7.5, color: T.muted })
}
