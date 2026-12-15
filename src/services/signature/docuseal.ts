import {
  SignatureConnectorError,
  type SignatureConnector,
  type SignatureEnvoi,
  type SignatureEtat,
  type SignatureFetchLike,
  type SignatureStatus,
  type SignatureWebhookLu,
} from '@/core/signature/connector'
import { versDocusealFields } from '@/core/signature/docuseal-champs'
import type { ResultatVerification, Verification } from './verification'
import { verifierSmtp } from './verification'

/**
 * L'adaptateur DocuSeal (https://www.docuseal.com/docs/api).
 *
 * - **Adresse** : la racine de l'API, telle quelle — `https://<instance>/api`
 *   pour une instance auto-hébergée, `https://api.docuseal.com` ou
 *   `https://api.docuseal.eu` pour le service hébergé.
 * - **Authentification** : en-tête `X-Auth-Token`.
 * - **Dépôt** : `POST /submissions/pdf`, `send_email: false` — DocuSeal
 *   n'écrit à personne, c'est Takta qui envoie le lien et le code. Cette route
 *   est marquée « Pro » dans la documentation de DocuSeal.
 * - **Signature** : la page `embed_src` du signataire, ouverte dans un nouvel
 *   onglet. Le formulaire embarqué de DocuSeal est un composant JavaScript, pas
 *   un cadre : Takta ne l'utilise pas.
 * - **Jeton** : c'est l'adresse `embed_src` elle-même. Elle ne voyage que vers
 *   la page client, jamais dans un courriel.
 */

export const PROVIDER_DOCUSEAL = 'docuseal'

const ROLE = 'Signataire'

interface Signataire {
  id?: number
  status?: string
  embed_src?: string
  decline_reason?: string | null
}

interface Soumission {
  id?: number
  status?: string
  submitters?: Signataire[]
}

export function createDocusealConnector(args: {
  fetchFn: SignatureFetchLike
  baseUrl: string
  apiKey: string
}): SignatureConnector {
  const api = args.baseUrl.replace(/\/+$/, '')

  async function appeler(chemin: string, init: { method: string; body?: unknown }): Promise<Response> {
    const headers: Record<string, string> = { 'X-Auth-Token': args.apiKey }
    let body: string | undefined
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(init.body)
    }
    const reponse = await args.fetchFn(`${api}${chemin}`, { method: init.method, headers, body })
    if (!reponse.ok) {
      throw new SignatureConnectorError(
        `Le prestataire de signature a refusé la requête (${reponse.status}).`,
        reponse.status,
      )
    }
    return reponse
  }

  async function lire(externalId: string): Promise<Soumission> {
    const r = await appeler(`/submissions/${encodeURIComponent(externalId)}`, { method: 'GET' })
    return (await r.json()) as Soumission
  }

  function lienDe(s: Soumission): string {
    const lien = s.submitters?.[0]?.embed_src ?? ''
    if (!/^https:\/\//.test(lien)) throw new SignatureConnectorError('Aucun lien de signature rendu.', 0)
    return lien
  }

  return {
    provider: PROVIDER_DOCUSEAL,

    async send(envoi: SignatureEnvoi) {
      const r = await appeler('/submissions/pdf', {
        method: 'POST',
        body: {
          name: envoi.titre,
          send_email: false,
          documents: [
            {
              name: envoi.fileName,
              file: Buffer.from(envoi.pdf).toString('base64'),
              fields: versDocusealFields(envoi.champs, ROLE),
            },
          ],
          submitters: [
            {
              role: ROLE,
              name: envoi.destinataire.nom,
              email: envoi.destinataire.email,
              external_id: envoi.reference,
              send_email: false,
            },
          ],
        },
      })
      const s = (await r.json()) as Soumission
      if (typeof s.id !== 'number' && typeof s.id !== 'string') {
        throw new SignatureConnectorError('Aucun identifiant de soumission rendu.', 0)
      }
      return { externalId: String(s.id), jetonSignataire: lienDe(s) }
    },

    async status(externalId: string): Promise<SignatureEtat> {
      const s = await lire(externalId)
      const signataire = s.submitters?.[0]
      return {
        statut: traduireStatut(s.status ?? '', signataire?.status ?? ''),
        motifRefus: signataire?.decline_reason ?? null,
      }
    },

    async download(externalId: string): Promise<Uint8Array> {
      const r = await appeler(`/submissions/${encodeURIComponent(externalId)}/documents?merge=true`, {
        method: 'GET',
      })
      const { documents } = (await r.json()) as { documents?: Array<{ url?: string }> }
      const url = documents?.[0]?.url ?? ''
      if (!/^https?:\/\//.test(url)) throw new SignatureConnectorError('Soumission sans document.', 0)
      const fichier = await args.fetchFn(url, { method: 'GET', headers: { 'X-Auth-Token': args.apiKey } })
      if (!fichier.ok) {
        throw new SignatureConnectorError(`Le document signé est indisponible (${fichier.status}).`, fichier.status)
      }
      return new Uint8Array(await fichier.arrayBuffer())
    },

    // Le lien d'un signataire DocuSeal ne change pas : le renouveler, c'est le
    // relire. Il échoue si la soumission a disparu, ce que l'appelant sait dire.
    async renouveler(externalId: string): Promise<string> {
      return lienDe(await lire(externalId))
    },

    async annuler(externalId: string): Promise<void> {
      await appeler(`/submissions/${encodeURIComponent(externalId)}`, { method: 'DELETE' })
    },

    async urlEmbarquee(jetonSignataire: string): Promise<string> {
      return jetonSignataire
    },
  }
}

/**
 * Un statut inconnu devient `EN_ATTENTE`, jamais une issue inventée : croire
 * qu'un document est signé sur la foi d'un mot qu'on ne comprend pas
 * verrouillerait un mois à tort.
 */
function traduireStatut(soumission: string, signataire: string): SignatureStatus {
  if (soumission === 'declined' || signataire === 'declined') return 'REFUSE'
  if (soumission === 'completed' || signataire === 'completed') return 'SIGNE'
  if (soumission === 'expired') return 'EXPIRE'
  return 'EN_ATTENTE'
}

const EVENEMENTS = new Set(['form.completed', 'form.declined'])

/**
 * Lecture d'une charge de webhook DocuSeal. Comme pour Documenso, elle ne
 * fait que désigner une soumission : l'état est relu par l'API.
 */
export function parseDocusealWebhook(rawBody: string): SignatureWebhookLu | null {
  let charge: unknown
  try {
    charge = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (typeof charge !== 'object' || charge === null || Array.isArray(charge)) return null
  const { event_type: evenement, data } = charge as {
    event_type?: unknown
    data?: { submission_id?: unknown; submission?: { id?: unknown } }
  }
  if (typeof evenement !== 'string' || !EVENEMENTS.has(evenement)) return null
  const id = data?.submission_id ?? data?.submission?.id
  if (typeof id !== 'number' && (typeof id !== 'string' || id === '')) return null
  return { candidats: [String(id)], eventId: `${evenement}:${id}` }
}

/** Le bouton « Tester » : une lecture authentifiée, rien n'est créé. */
export async function verifierDocuseal(args: {
  baseUrl: string
  apiKey: string
  fetchFn: SignatureFetchLike
  smtpConfigure: boolean
}): Promise<ResultatVerification> {
  const api = args.baseUrl.replace(/\/+$/, '')
  let instance: Verification
  let cle: Verification
  try {
    const r = await args.fetchFn(`${api}/submissions?limit=1`, {
      method: 'GET',
      headers: { 'X-Auth-Token': args.apiKey },
    })
    void r.body?.cancel().catch(() => {})
    const json = (r.headers.get('content-type') ?? '').includes('application/json')
    if (r.status === 401 || r.status === 403) {
      instance = { cle: 'instance', etat: 'ok', texte: "L'API DocuSeal répond." }
      cle = { cle: 'cle', etat: 'echec', texte: `La clé d'API est refusée par DocuSeal (${r.status}).` }
    } else if (r.ok && json) {
      instance = { cle: 'instance', etat: 'ok', texte: "L'API DocuSeal répond." }
      cle = { cle: 'cle', etat: 'ok', texte: "La clé d'API est acceptée." }
    } else {
      instance = {
        cle: 'instance',
        etat: 'echec',
        texte: `L'adresse répond (${r.status}), mais pas comme l'API DocuSeal : vérifiez qu'elle se termine par /api sur une instance auto-hébergée.`,
      }
      cle = { cle: 'cle', etat: 'non-verifie', texte: "La clé d'API n'a pas pu être vérifiée." }
    }
  } catch {
    instance = { cle: 'instance', etat: 'echec', texte: "L'API DocuSeal ne répond pas : adresse injoignable." }
    cle = { cle: 'cle', etat: 'non-verifie', texte: "La clé d'API n'a pas pu être vérifiée." }
  }
  const verifications = [instance, cle, verifierSmtp(args.smtpConfigure)]
  return { ok: verifications.every((v) => v.etat === 'ok'), verifications }
}
