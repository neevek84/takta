import type {
  SignatureAffichage,
  SignatureConnector,
  SignatureEvenementsCadre,
  SignatureFetchLike,
  SignatureWebhookLu,
} from '@/core/signature/connector'
import { PROVIDER_DOCUMENSO, PROVIDER_INTEGRE } from './constants'
import { createDocumensoConnector, parseDocumensoWebhook } from './documenso'
import {
  PROVIDER_DOCUSEAL,
  createDocusealConnector,
  parseDocusealWebhook,
  verifierDocuseal,
} from './docuseal'
import { createIntegreConnector } from './integre'
import { verifierDocumenso, verifierSmtp, type ResultatVerification } from './verification'

/**
 * Le catalogue des outils de signature que Takta sait piloter.
 *
 * **Brancher un nouvel outil, c'est ajouter une entrée ici** — un adaptateur
 * qui implémente `SignatureConnector` et décrit ce qui varie d'un outil à
 * l'autre : les champs de l'écran de réglage, l'en-tête et la charge de son
 * webhook, les messages de son cadre, et s'il accepte d'être encadré. Le cœur
 * (envoi, balayage, page client, courriels) ne change pas.
 *
 * Les adaptateurs s'ajoutent par contribution au dépôt, relus, jamais chargés
 * à chaud : un adaptateur voit les CRA et les secrets de l'instance.
 *
 * Une instance n'utilise qu'un outil à la fois. Sans outil réglé, Takta
 * fonctionne en **mode manuel** : le CRA se télécharge, les transitions sont
 * manuelles, et le PDF signé par n'importe quel moyen se dépose sur l'écran du
 * CRA.
 */

/** Ce que l'écran de réglage saisit, et que l'adaptateur reçoit. */
export interface ConfigurationPrestataire {
  baseUrl: string
  apiKey: string
}

interface ChampReglage {
  libelle: string
  aide: string
  exemple?: string
}

export interface PrestataireSignature {
  /** écrit dans `ExternalLink.provider` et `SignatureRequest.provider` : ne change jamais */
  id: string
  libelle: string
  /** cadre embarqué si l'outil l'accepte, sinon nouvel onglet ; `INTEGRE` pour Takta lui-même */
  affichage: SignatureAffichage
  /**
   * Takta sert lui-même d'outil : ni instance, ni clé, ni webhook. L'écran
   * de réglage ne demande rien d'autre que le choix.
   */
  integre?: boolean
  evenementsCadre: SignatureEvenementsCadre
  champs: { baseUrl: ChampReglage; apiKey: ChampReglage }
  webhook: {
    /** l'en-tête où l'outil recopie le secret partagé, en minuscules */
    enteteSecret: string
    /** les événements à cocher chez l'outil, pour l'écran de réglage */
    evenements: readonly string[]
    /** où, chez l'outil, se déclare le webhook */
    aide: string
    /** l'identifiant d'enveloppe de la charge, ou `null` si elle ne concerne pas Takta */
    lire(rawBody: string): SignatureWebhookLu | null
  }
  creer(config: ConfigurationPrestataire, fetchFn: SignatureFetchLike): SignatureConnector
  /** l'origine que la page client autorise en `frame-src` ; `''` = aucune */
  origineCadre(config: ConfigurationPrestataire): string
  verifier(args: {
    config: ConfigurationPrestataire
    fetchFn: SignatureFetchLike
    smtpConfigure: boolean
  }): Promise<ResultatVerification>
}

function origineDe(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

const DOCUMENSO: PrestataireSignature = {
  id: PROVIDER_DOCUMENSO,
  libelle: 'Documenso',
  affichage: 'CADRE',
  evenementsCadre: {
    signe: ['document-completed'],
    refuse: ['document-rejected'],
    erreur: ['document-error'],
  },
  champs: {
    baseUrl: {
      libelle: "URL de l'instance Documenso",
      aide: 'Documenso 2.0 ou plus.',
      exemple: 'https://sign.exemple.invalid',
    },
    apiKey: { libelle: "Clé d'API", aide: '' },
  },
  webhook: {
    enteteSecret: 'x-documenso-secret',
    evenements: ['DOCUMENT_COMPLETED', 'DOCUMENT_REJECTED', 'DOCUMENT_CANCELLED'],
    aide: 'Dans Documenso, ouvrez les réglages de l’équipe, section « Webhooks », et créez-en un avec l’URL, les événements et le secret ci-dessous.',
    lire: parseDocumensoWebhook,
  },
  creer: (config, fetchFn) => createDocumensoConnector({ ...config, fetchFn }),
  origineCadre: (config) => origineDe(config.baseUrl),
  verifier: ({ config, fetchFn, smtpConfigure }) =>
    verifierDocumenso({ baseUrl: config.baseUrl, apiKey: config.apiKey, fetchFn, smtpConfigure }),
}

const DOCUSEAL: PrestataireSignature = {
  id: PROVIDER_DOCUSEAL,
  libelle: 'DocuSeal',
  // Son formulaire embarqué est un composant JavaScript, pas un cadre : le
  // client signe sur la page DocuSeal, dans un nouvel onglet.
  affichage: 'ONGLET',
  evenementsCadre: { signe: [], refuse: [], erreur: [] },
  champs: {
    baseUrl: {
      libelle: "URL de l'API DocuSeal",
      aide: 'https://<instance>/api en auto-hébergé, https://api.docuseal.eu ou .com en service hébergé. Offre Pro requise pour le dépôt de PDF.',
      exemple: 'https://docuseal.exemple.invalid/api',
    },
    apiKey: { libelle: "Clé d'API", aide: 'Console DocuSeal, rubrique API.' },
  },
  webhook: {
    enteteSecret: 'x-takta-secret',
    evenements: ['form.completed', 'form.declined'],
    aide: 'Dans DocuSeal, ouvrez la Console, rubrique « Webhooks », et créez-en un avec l’URL et les événements ci-dessous. Puis, dans « Security », onglet « Secret », saisissez la clé X-Takta-Secret et, comme valeur, le secret ci-dessous.',
    lire: parseDocusealWebhook,
  },
  creer: (config, fetchFn) => createDocusealConnector({ ...config, fetchFn }),
  origineCadre: () => '',
  verifier: ({ config, fetchFn, smtpConfigure }) =>
    verifierDocuseal({ baseUrl: config.baseUrl, apiKey: config.apiKey, fetchFn, smtpConfigure }),
}

/**
 * La signature intégrée : Takta lui-même, sans prestataire. Le client approuve
 * sur la page `/v/…` (case, nom, signature dessinée facultative) ; c'est une
 * signature électronique simple, et sa preuve est le PDF scellé.
 *
 * **Un choix explicite**, jamais le défaut : sans outil réglé, Takta reste en
 * mode manuel.
 */
const INTEGRE: PrestataireSignature = {
  id: PROVIDER_INTEGRE,
  libelle: 'Signature intégrée à Takta (sans prestataire)',
  affichage: 'INTEGRE',
  integre: true,
  evenementsCadre: { signe: [], refuse: [], erreur: [] },
  champs: {
    baseUrl: { libelle: '', aide: '' },
    apiKey: { libelle: '', aide: '' },
  },
  webhook: {
    enteteSecret: '',
    evenements: [],
    aide: '',
    lire: () => null,
  },
  creer: () => createIntegreConnector(),
  origineCadre: () => '',
  verifier: async ({ smtpConfigure }) => {
    const smtp = verifierSmtp(smtpConfigure)
    return {
      ok: smtp.etat === 'ok',
      verifications: [
        {
          cle: 'configuration',
          etat: 'ok',
          texte: 'Signature intégrée : aucun prestataire à joindre, le client approuve sur la page de son lien.',
        },
        smtp,
      ],
    }
  },
}

/** Dans l'ordre de l'écran. Le premier est celui des variables d'environnement historiques. */
export const PRESTATAIRES: readonly PrestataireSignature[] = [DOCUMENSO, DOCUSEAL, INTEGRE]

export function prestataireParId(id: string): PrestataireSignature | null {
  return PRESTATAIRES.find((p) => p.id === id) ?? null
}
