import { metadonneesServeur } from '@/services/mcp/oauth'
import { CORS, origineDe, preflight } from '@/services/mcp/http'

export const dynamic = 'force-dynamic'

/** Les métadonnées du serveur d'autorisation (RFC 8414). */
export function GET(request: Request): Response {
  return Response.json(metadonneesServeur(origineDe(request)), { headers: CORS })
}

export const OPTIONS = preflight
