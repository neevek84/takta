import { z } from 'zod'
import { OUTILS, ErreurOutil, type OutilMcp } from './outils'
import { journalErreur } from '@/services/log'

/**
 * Le protocole MCP, transport « Streamable HTTP », en mode **sans état** :
 * chaque requête POST porte un message JSON-RPC et reçoit sa réponse en JSON.
 * Ni session, ni flux SSE — rien de ce que ces outils font n'en a besoin, et
 * l'application tourne sur une seule instance derrière un NAS.
 *
 * Écrit à la main plutôt qu'avec le SDK : quatre méthodes, aucune dépendance
 * de plus, et un comportement que les tests décrivent entièrement.
 */

export const VERSIONS_PRISES_EN_CHARGE = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const NOM_SERVEUR = 'takta'

const INSTRUCTIONS = [
  'Takta tient les comptes rendus d’activité (CRA) d’un consultant indépendant.',
  'Commencer par `lister_prestations` : il donne les `lineId`, les créneaux et l’engagement.',
  'Un jour passé se saisit en réalisé, aujourd’hui et un jour à venir en prévisionnel : le serveur en décide.',
  'Avant `generer_cra`, demander à la personne ce qu’il faut faire du prévisionnel (VALIDER ou SUPPRIMER).',
  'L’envoi au client, la validation et la facturation se font à l’écran de Takta, jamais ici.',
].join('\n')

type Id = string | number | null

interface Requete {
  jsonrpc: '2.0'
  id?: Id
  method: string
  params?: Record<string, unknown>
}

export type Reponse =
  | { jsonrpc: '2.0'; id: Id; result: unknown }
  | { jsonrpc: '2.0'; id: Id; error: { code: number; message: string } }

const ERREUR_ANALYSE = -32700
const REQUETE_INVALIDE = -32600
const METHODE_INCONNUE = -32601
const PARAMETRES_INVALIDES = -32602

function erreur(id: Id, code: number, message: string): Reponse {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function estRequete(m: unknown): m is Requete {
  return (
    typeof m === 'object' &&
    m !== null &&
    (m as Requete).jsonrpc === '2.0' &&
    typeof (m as Requete).method === 'string'
  )
}

function decrire(o: OutilMcp) {
  const { $schema: _ignore, ...inputSchema } = z.toJSONSchema(o.schema) as Record<string, unknown>
  return {
    name: o.name,
    title: o.title,
    description: o.description,
    inputSchema,
    annotations: {
      title: o.title,
      readOnlyHint: o.lecture,
      destructiveHint: false,
      idempotentHint: o.lecture,
      openWorldHint: false,
    },
  }
}

function texte(contenu: unknown, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: typeof contenu === 'string' ? contenu : JSON.stringify(contenu, null, 2),
      },
    ],
    ...(isError && { isError: true }),
  }
}

async function appelerOutil(userId: string, params: Record<string, unknown> | undefined) {
  const nom = params?.name
  const outil = OUTILS.find((o) => o.name === nom)
  if (outil === undefined) return null

  const lu = outil.schema.safeParse(params?.arguments ?? {})
  if (!lu.success) {
    return texte(
      `Arguments invalides : ${lu.error.issues.map((i) => `${i.path.join('.') || '(racine)'} — ${i.message}`).join(' ; ')}`,
      true,
    )
  }

  try {
    return texte(await outil.executer(userId, lu.data as never))
  } catch (e) {
    if (e instanceof ErreurOutil) return texte(e.message, true)
    journalErreur('mcp.outil.echec', e, { outil: outil.name })
    return texte('Erreur interne de Takta. Le détail est dans le journal du serveur.', true)
  }
}

/**
 * Traite un message JSON-RPC. `null` : c'était une notification ou une
 * réponse, il n'y a rien à rendre (le transport répond 202).
 */
export async function traiterMessage(userId: string, message: unknown): Promise<Reponse | null> {
  if (!estRequete(message)) {
    const id = (message as { id?: Id } | null)?.id ?? null
    // Une réponse du client à une requête du serveur : ce serveur n'en émet pas.
    if (typeof message === 'object' && message !== null && ('result' in message || 'error' in message)) {
      return null
    }
    return erreur(id, REQUETE_INVALIDE, 'Requête JSON-RPC invalide.')
  }

  // Une notification n'attend aucune réponse (`notifications/initialized`…).
  if (message.id === undefined) return null
  const id = message.id

  switch (message.method) {
    case 'initialize': {
      const demandee = message.params?.protocolVersion
      const version =
        typeof demandee === 'string' && VERSIONS_PRISES_EN_CHARGE.includes(demandee)
          ? demandee
          : VERSIONS_PRISES_EN_CHARGE[0]!
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: NOM_SERVEUR, title: 'Takta', version: process.env.npm_package_version ?? '1' },
          instructions: INSTRUCTIONS,
        },
      }
    }

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} }

    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: OUTILS.map(decrire) } }

    case 'tools/call': {
      const resultat = await appelerOutil(userId, message.params)
      if (resultat === null) {
        return erreur(id, PARAMETRES_INVALIDES, `Outil inconnu : ${String(message.params?.name)}.`)
      }
      return { jsonrpc: '2.0', id, result: resultat }
    }

    // Ce serveur n'a ni ressources ni gabarits : des listes vides plutôt
    // qu'une erreur, certains clients les demandent sans vérifier.
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } }
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } }

    default:
      return erreur(id, METHODE_INCONNUE, `Méthode inconnue : ${message.method}.`)
  }
}

export const CODE_ERREUR_ANALYSE = ERREUR_ANALYSE
