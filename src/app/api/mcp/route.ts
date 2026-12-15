import { ouvrirAccesMcp } from '@/services/mcp/acces'
import { traiterMessage, CODE_ERREUR_ANALYSE } from '@/services/mcp/protocole'

export const dynamic = 'force-dynamic'

/**
 * Le serveur MCP de Takta — transport « Streamable HTTP », sans état.
 *
 * Un client MCP (Claude Desktop, Claude Code…) y saisit du temps et génère
 * des CRA au nom du compte désigné par `CRA_MCP_UTILISATEUR`, avec le jeton
 * `CRA_MCP_TOKEN`. Voir `src/services/mcp/`.
 */
export async function POST(request: Request): Promise<Response> {
  const acces = await ouvrirAccesMcp(request)
  if (!acces.ok) return acces.response

  let corps: unknown
  try {
    corps = await request.json()
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: CODE_ERREUR_ANALYSE, message: 'JSON illisible.' } },
      { status: 400 },
    )
  }

  // Les lots JSON-RPC ont quitté le protocole en 2025-06-18 ; les servir ne
  // coûte rien et garde les clients plus anciens.
  if (Array.isArray(corps)) {
    const reponses = []
    for (const message of corps) {
      const r = await traiterMessage(acces.userId, message)
      if (r !== null) reponses.push(r)
    }
    return reponses.length === 0 ? new Response(null, { status: 202 }) : Response.json(reponses)
  }

  const reponse = await traiterMessage(acces.userId, corps)
  return reponse === null ? new Response(null, { status: 202 }) : Response.json(reponse)
}

/** Aucun flux serveur → client : le transport sans état l'annonce par un 405. */
export function GET(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}

export function DELETE(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}
