/**
 * Le point d'extension déclaré dès le lot 0. **C'est lui le livrable du lot
 * 3**, pas Documenso : le cœur ne doit jamais savoir quel prestataire de
 * signature est branché, ni même s'il y en a un.
 *
 * Module pur : aucune dépendance à Prisma, à Next ni au réseau.
 */

export type SignatureStatus = 'EN_ATTENTE' | 'SIGNE' | 'REFUSE' | 'EXPIRE'

export const SIGNATURE_STATUSES: readonly SignatureStatus[] = [
  'EN_ATTENTE',
  'SIGNE',
  'REFUSE',
  'EXPIRE',
]

export function estStatutDeSignature(valeur: string): valeur is SignatureStatus {
  return (SIGNATURE_STATUSES as readonly string[]).includes(valeur)
}

export interface SignatureContact {
  nom: string
  email: string
}

/**
 * Un champ à faire remplir par le signataire, situé dans le document.
 *
 * Les coordonnées sont en **points PDF, origine en bas à gauche** — la
 * convention du format. Un connecteur qui parle en pourcentages de page les
 * convertit lui-même : c'est sa traduction, pas celle du cœur.
 *
 * `ancre` porte la chaîne posée invisible au même endroit dans le document,
 * pour les prestataires qui placent leurs champs en cherchant du texte plutôt
 * qu'en recevant des coordonnées.
 */
export interface SignatureChamp {
  nature: 'SIGNATURE' | 'DATE'
  ancre: string
  /** numéro de page, à partir de 1 */
  page: number
  x: number
  y: number
  largeur: number
  hauteur: number
  /**
   * Les dimensions de la page qui le porte, en points.
   *
   * Elles voyagent avec le champ parce que plusieurs prestataires attendent
   * des **pourcentages** de page : sans elles, le connecteur devrait rouvrir
   * le PDF pour les retrouver, ou les supposer — et un CRA est en paysage.
   */
  pageLargeur: number
  pageHauteur: number
}

export interface SignatureEnvoi {
  titre: string
  fileName: string
  pdf: Uint8Array
  destinataire: SignatureContact
  champs: ReadonlyArray<SignatureChamp>
  /**
   * Notre identifiant — celui du CRA. Le prestataire le rend dans ses
   * webhooks : la correspondance ne repose plus seulement sur l'identifiant
   * qu'il a choisi.
   */
  reference: string
}

/** Ce que le prestataire rend à l'envoi. */
export interface SignatureDepot {
  externalId: string
  /**
   * Le jeton de signature du destinataire. C'est lui que le cadre embarqué
   * charge ; il ne voyage jamais dans un courriel.
   */
  jetonSignataire: string
}

/** L'état rapporté par le prestataire, motif de refus compris. */
export interface SignatureEtat {
  statut: SignatureStatus
  motifRefus: string | null
}

export interface SignatureConnector {
  /** identifiant du prestataire, tel qu'il sera écrit dans `ExternalLink.provider` */
  readonly provider: string
  /** confie le document **sans que le prestataire n'écrive à personne** */
  send(envoi: SignatureEnvoi): Promise<SignatureDepot>
  /** l'état courant — c'est aussi ce que relit un webhook, qui n'est qu'un signal */
  status(externalId: string): Promise<SignatureEtat>
  /** le document signé, avec sa piste d'audit, à archiver tel quel */
  download(externalId: string): Promise<Uint8Array>
  /**
   * Renouvelle le lien de signature et rend le jeton à jour — jamais vide :
   * le connecteur lève si le prestataire n'en rend pas. Pour un envoi
   * antérieur au lot 3b, distribué par courriel du prestataire, renouveler
   * fait aussi que le prestataire réécrit lui-même au client.
   */
  renouveler(externalId: string): Promise<string>
  /** retire l'enveloppe : plus personne ne peut la signer */
  annuler(externalId: string): Promise<void>
  /**
   * L'adresse où le client signe pour ce jeton, nom et adresse verrouillés —
   * chargée dans le cadre embarqué, ou ouverte dans un nouvel onglet selon
   * l'`affichage` du prestataire.
   *
   * Asynchrone : certains prestataires ne rendent qu'un lien court, à usage
   * unique, qu'il faut redemander à chaque ouverture de la page client.
   */
  urlEmbarquee(jetonSignataire: string, signataire: SignatureContact): Promise<string>
}

/**
 * Comment le client signe : dans un cadre embarqué dans la page `/v/…`, ou
 * dans un nouvel onglet chez le prestataire quand celui-ci refuse d'être
 * encadré. Le cadre reste le choix par défaut. `INTEGRE` : sans prestataire,
 * la page montre son propre bloc d'approbation.
 */
export type SignatureAffichage = 'CADRE' | 'ONGLET' | 'INTEGRE'

/**
 * Les valeurs du champ `action` (ou équivalent) des messages que le cadre du
 * prestataire poste à la page. Chaque prestataire a les siennes ; la page ne
 * connaît que ces trois sens. Ces messages ne sont **crus sur rien** : ils ne
 * font que déclencher une relecture de l'état chez le prestataire.
 */
export interface SignatureEvenementsCadre {
  signe: readonly string[]
  refuse: readonly string[]
  erreur: readonly string[]
}

/** Ce qu'un webhook de prestataire apprend à Takta, une fois lu. */
export interface SignatureWebhookLu {
  /** identifiants possibles de l'enveloppe, à chercher dans `ExternalLink` */
  candidats: string[]
  /** identifiant de l'événement, pour ignorer un rejeu */
  eventId: string
}

/**
 * Le transport, toujours injecté. C'est ce qui permet de tester le vrai
 * connecteur — ses URLs, ses en-têtes, sa traduction des statuts — sans
 * qu'aucun test ne touche le réseau.
 *
 * Nommé `SignatureFetchLike` et non `FetchLike` : `@/integrations/google/calendar`
 * exporte déjà un `FetchLike` au corps strictement JSON. Les deux signatures
 * diffèrent (le téléversement d'un PDF passe des octets), et deux types
 * homonymes importés côte à côte dans un même service auraient obligé à
 * renommer à l'import, là où la collision se lit mal.
 *
 * Le corps peut être un `FormData` : la création d'une enveloppe v2 est multipart.
 */
export type SignatureFetchLike = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string | Uint8Array | FormData
  },
) => Promise<Response>

export class SignatureConnectorError extends Error {
  readonly statusCode: number

  constructor(message: string, statusCode = 0) {
    super(message)
    this.name = 'SignatureConnectorError'
    this.statusCode = statusCode
  }
}
