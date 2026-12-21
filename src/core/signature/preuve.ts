/**
 * La signature intégrée : ce que le client a fait sur la page `/v/…`, et le
 * document scellé qui en témoigne.
 *
 * Sans prestataire, **Takta est son propre outil de signature** : le client,
 * identifié par le code à usage unique reçu par courriel, coche « j'approuve »,
 * tape son nom et, s'il le veut, dessine sa signature. C'est une signature
 * électronique **simple** au sens de l'article 25 du règlement eIDAS :
 * recevable, mais sans présomption de fiabilité. Sa force tient à la preuve
 * qu'on garde — d'où ce module.
 *
 * Pur : aucune base, aucun réseau, aucun Next.
 */
import { createHash } from 'node:crypto'
import type { CraDocument } from '../cra/document'
import { layoutCraDocument } from '../cra/layout'
import { zonesSignature } from '../cra/signature-zones'
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  largeurApprox,
  renderPdf,
  type PdfLine,
  type PdfPage,
  type PdfText,
} from '../pdf/writer'
import { THEME_ATELIER_CLAIR } from '../theme/tokens'
import { normaliserTraits, type Traits } from './traits'

export { normaliserTraits, POINTS_MAX, TRAITS_MAX, type Traits } from './traits'

const T = THEME_ATELIER_CLAIR

export const NOM_MAX = 120
export const MOTIF_MAX = 1000
const NAVIGATEUR_MAX = 300

export interface PreuveIntegree {
  version: 1
  decision: 'APPROUVE' | 'REFUSE'
  /** l'enveloppe de l'envoi : une preuve ne sert jamais un autre envoi */
  externalId: string
  numero: number
  /** le nom que le client a tapé */
  nom: string
  traits: Traits
  /** l'adresse à laquelle le code a été envoyé, et qui l'a rendu */
  email: string
  /** ISO 8601, horloge du serveur */
  le: string
  ip: string | null
  navigateur: string
  /** SHA-256 du contenu figé que la page montrait */
  empreinteContenu: string
  lienId: string
}

/** Un nom tapé, propre : espaces réduits, longueur bornée ; `''` s'il n'y a rien. */
export function nettoyerNom(brut: string): string {
  return brut.replace(/\s+/g, ' ').trim().slice(0, NOM_MAX)
}

export function nettoyerNavigateur(brut: string | null): string {
  return (brut ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, NAVIGATEUR_MAX)
}

export function serialiserPreuve(preuve: PreuveIntegree): string {
  return JSON.stringify(preuve)
}

/** Relit une preuve ; `null` si la colonne est vide ou illisible. */
export function lirePreuve(json: string): PreuveIntegree | null {
  if (json === '') return null
  try {
    const v = JSON.parse(json) as Partial<PreuveIntegree>
    if (v.version !== 1 || (v.decision !== 'APPROUVE' && v.decision !== 'REFUSE')) return null
    if (typeof v.externalId !== 'string' || typeof v.le !== 'string') return null
    return {
      version: 1,
      decision: v.decision,
      externalId: v.externalId,
      numero: typeof v.numero === 'number' ? v.numero : 0,
      nom: typeof v.nom === 'string' ? v.nom : '',
      traits: normaliserTraits(v.traits ?? []) ?? [],
      email: typeof v.email === 'string' ? v.email : '',
      le: v.le,
      ip: typeof v.ip === 'string' ? v.ip : null,
      navigateur: typeof v.navigateur === 'string' ? v.navigateur : '',
      empreinteContenu: typeof v.empreinteContenu === 'string' ? v.empreinteContenu : '',
      lienId: typeof v.lienId === 'string' ? v.lienId : '',
    }
  } catch {
    return null
  }
}

/** SHA-256 hexadécimal d'un fichier. */
export function empreinteOctets(octets: Uint8Array): string {
  return createHash('sha256').update(octets).digest('hex')
}

const PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** « 21/12/2026 10:04:31 », heure de Paris. */
export function horodatageParis(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : PARIS.format(d).replace(',', '')
}

/** « 21/12/2026 », heure de Paris. */
function dateParis(iso: string): string {
  return horodatageParis(iso).slice(0, 10)
}

/** Coupe un texte en lignes qui tiennent dans `largeur` points. */
function couper(texte: string, largeur: number, taille: number): string[] {
  const lignes: string[] = []
  let courante = ''
  for (const mot of texte.split(' ')) {
    const essai = courante === '' ? mot : `${courante} ${mot}`
    if (largeurApprox(essai, taille) <= largeur || courante === '') {
      // Un mot plus long que la ligne (empreinte, navigateur) se coupe à la
      // largeur, sans quoi il déborderait de la page.
      if (largeurApprox(essai, taille) > largeur && courante === '') {
        let morceau = ''
        for (const c of mot) {
          if (largeurApprox(morceau + c, taille) > largeur) {
            lignes.push(morceau)
            morceau = ''
          }
          morceau += c
        }
        courante = morceau
      } else {
        courante = essai
      }
    } else {
      lignes.push(courante)
      courante = mot
    }
  }
  if (courante !== '') lignes.push(courante)
  return lignes
}

/**
 * Les traits, mis à l'échelle de la zone de signature du PDF. Une ligne de
 * longueur nulle (un clic) devient un point visible.
 */
export function traitsDansZone(
  traits: Traits,
  zone: { x: number; y: number; largeur: number; hauteur: number },
): PdfLine[] {
  const marge = 2
  const l = zone.largeur - 2 * marge
  const h = zone.hauteur - 2 * marge
  const px = (x: number) => zone.x + marge + (x / 1000) * l
  // L'écran compte vers le bas, le PDF vers le haut.
  const py = (y: number) => zone.y + marge + (1 - y / 1000) * h
  const lignes: PdfLine[] = []
  for (const trait of traits) {
    if (trait.length === 1) {
      const [x, y] = trait[0]!
      lignes.push({ x1: px(x!), y1: py(y!), x2: px(x!) + 0.6, y2: py(y!), thickness: 1.2, color: T.ink })
      continue
    }
    for (let i = 1; i < trait.length; i++) {
      const [x1, y1] = trait[i - 1]!
      const [x2, y2] = trait[i]!
      lignes.push({ x1: px(x1!), y1: py(y1!), x2: px(x2!), y2: py(y2!), thickness: 1.2, color: T.ink })
    }
  }
  return lignes
}

export interface ContexteScelle {
  document: CraDocument
  /** SHA-256 du contenu figé, tel qu'en base */
  empreinteContenu: string
  preuve: PreuveIntegree
  /** le destinataire de l'envoi, figé à l'envoi */
  destinataire: { nom: string; email: string }
}

/**
 * Le document que le client a approuvé, **recomposé depuis le contenu figé**
 * — jamais depuis les saisies vivantes —, avec sa signature dans le pavé
 * « Bon pour accord », suivi d'une page de preuve.
 *
 * Composé une seule fois, à l'approbation, puis archivé : comme le PDF d'un
 * prestataire, il ne se regénère plus.
 */
export function composerPdfScelle(ctx: ContexteScelle): Uint8Array {
  if (ctx.preuve.decision !== 'APPROUVE') {
    throw new Error('Seule une approbation produit un document signé.')
  }
  const pages = layoutCraDocument(ctx.document)
  const zones = zonesSignature(pages)

  const pageSignature = pages[zones.signature.page - 1]!
  const pageDate = pages[zones.date.page - 1]!

  pageDate.texts.push({
    x: zones.date.x,
    y: zones.date.y + 3,
    size: 9,
    text: dateParis(ctx.preuve.le),
    color: T.ink,
  })

  if (ctx.preuve.traits.length > 0) {
    pageSignature.lines.push(...traitsDansZone(ctx.preuve.traits, zones.signature))
  } else {
    pageSignature.texts.push({
      x: zones.signature.x,
      y: zones.signature.y + 14,
      size: 11,
      bold: true,
      text: ctx.preuve.nom,
      color: T.ink,
    })
  }
  // Sous la ligne pointillée, dans le pavé : jamais sous le trait du client.
  pageSignature.texts.push({
    x: zones.signature.x,
    y: zones.signature.y - 8,
    size: 6,
    text: `Approuvé électroniquement · voir la page de preuve`,
    color: T.muted,
  })

  pages.push(pageDePreuve(ctx, pages.length + 1))
  return renderPdf(pages)
}

/** La dernière page : ce qui s'est passé, qui l'a fait, et de quoi le vérifier. */
export function pageDePreuve(ctx: ContexteScelle, numero: number): PdfPage {
  const marge = 56
  const largeur = A4_WIDTH_PT - 2 * marge
  const texts: PdfText[] = []
  const lines: PdfLine[] = []
  let y = A4_HEIGHT_PT - 72

  const ecrire = (texte: string, opts: { size?: number; bold?: boolean; muted?: boolean; retrait?: number } = {}) => {
    const size = opts.size ?? 9.5
    const retrait = opts.retrait ?? 0
    for (const ligne of couper(texte, largeur - retrait, size)) {
      texts.push({ x: marge + retrait, y, size, text: ligne, bold: opts.bold, color: opts.muted ? T.muted : T.ink })
      y -= size + 4.5
    }
  }
  const rubrique = (libelle: string, valeur: string) => {
    ecrire(libelle.toUpperCase(), { size: 7, bold: true, muted: true })
    ecrire(valeur, { retrait: 0 })
    y -= 5
  }

  const d = ctx.document
  const p = ctx.preuve

  ecrire('Certificat d’approbation électronique', { size: 16, bold: true })
  y -= 4
  ecrire(`Compte-rendu d’activité · ${d.clientNom} · ${d.missionLabel} · ${d.moisLibelle}`, { muted: true })
  y -= 6
  lines.push({ x1: marge, y1: y + 4, x2: A4_WIDTH_PT - marge, y2: y + 4, thickness: 0.6, color: T.rule })
  y -= 12

  rubrique('Décision', 'Approuvé. Le signataire a coché « J’ai vérifié ce compte-rendu d’activité et je l’approuve ».')
  rubrique('Nom saisi par le signataire', p.nom)
  rubrique('Destinataire de l’envoi', `${ctx.destinataire.nom} <${ctx.destinataire.email}>`)
  rubrique(
    'Identification',
    `Code à usage unique envoyé à ${p.email} et saisi avant l’approbation. Aucun autre moyen n’ouvre la page du document.`,
  )
  rubrique('Date et heure', `${horodatageParis(p.le)} (heure de Paris) · ${p.le} (UTC)`)
  rubrique('Adresse IP', p.ip ?? 'non déterminée')
  rubrique('Navigateur', p.navigateur !== '' ? p.navigateur : 'non transmis')
  rubrique('Émetteur', d.emetteur.nom !== '' ? d.emetteur.nom : '—')
  rubrique('Envoi', `n° ${p.numero} · référence ${p.externalId}`)
  rubrique('Empreinte SHA-256 du contenu approuvé', ctx.empreinteContenu)
  rubrique(
    'Signature dessinée',
    p.traits.length > 0 ? 'Oui, reproduite dans le pavé « Bon pour accord ».' : 'Non. Le nom saisi tient lieu de signature.',
  )

  y -= 6
  lines.push({ x1: marge, y1: y + 6, x2: A4_WIDTH_PT - marge, y2: y + 6, thickness: 0.6, color: T.rule })
  y -= 8
  ecrire(
    'Signature électronique simple au sens de l’article 25 du règlement (UE) n° 910/2014 (eIDAS). ' +
      'L’empreinte SHA-256 de ce fichier est consignée dans le journal chaîné de l’outil au moment de ' +
      'l’approbation : un fichier modifié ne la reproduit plus. Une copie de ce fichier est adressée ' +
      'au signataire par courriel.',
    { size: 8, muted: true },
  )

  texts.push({ x: marge, y: 40, size: 7.5, text: 'Page de preuve, produite par Takta', color: T.muted })
  texts.push({
    x: A4_WIDTH_PT - marge - largeurApprox(`Page ${numero}`, 7.5),
    y: 40,
    size: 7.5,
    text: `Page ${numero}`,
    color: T.muted,
  })

  return { texts, lines, width: A4_WIDTH_PT, height: A4_HEIGHT_PT }
}
