import { metadonneesRessource } from '@/services/mcp/oauth'
import { CORS, origineDe, preflight } from '@/services/mcp/http'

export const dynamic = 'force-dynamic'

/**
 * Les métadonnées de la ressource protégée (RFC 9728), servies à la racine
 * et sous le chemin du serveur MCP (`…/api/mcp`), les deux endroits où un
 * client les cherche.
 */
export function GET(request: Request): Response {
  return Response.json(metadonneesRessource(origineDe(request)), { headers: CORS })
}

export const OPTIONS = preflight
