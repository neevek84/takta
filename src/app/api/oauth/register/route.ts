import { ErreurOAuth, inscrireClient } from '@/services/mcp/oauth'
import { CORS, preflight } from '@/services/mcp/http'

export const dynamic = 'force-dynamic'

/**
 * Inscription dynamique d'un client (RFC 7591) : c'est ainsi que claude.ai se
 * présente. Ouverte, mais seules les adresses de retour de Claude sont admises.
 */
export async function POST(request: Request): Promise<Response> {
  let meta: unknown
  try {
    meta = await request.json()
  } catch {
    return Response.json(
      { error: 'invalid_client_metadata', error_description: 'JSON illisible.' },
      { status: 400, headers: CORS },
    )
  }
  try {
    return Response.json(await inscrireClient(meta), { status: 201, headers: CORS })
  } catch (e) {
    if (e instanceof ErreurOAuth) {
      return Response.json(
        { error: e.code, error_description: e.message },
        { status: e.status, headers: CORS },
      )
    }
    throw e
  }
}

export const OPTIONS = preflight
