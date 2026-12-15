import { echangerCode, ErreurOAuth, rafraichir } from '@/services/mcp/oauth'
import { CORS, preflight } from '@/services/mcp/http'

export const dynamic = 'force-dynamic'

const SANS_CACHE = { ...CORS, 'Cache-Control': 'no-store', Pragma: 'no-cache' }

/** Le point d'échange de jetons (RFC 6749 §4.1.3, §6), en formulaire. */
export async function POST(request: Request): Promise<Response> {
  let corps: URLSearchParams
  try {
    corps = new URLSearchParams(await request.text())
  } catch {
    return erreur(new ErreurOAuth('invalid_request', 'Corps illisible.'))
  }
  const champ = (nom: string) => corps.get(nom) ?? undefined

  try {
    switch (corps.get('grant_type')) {
      case 'authorization_code':
        return Response.json(
          await echangerCode({
            code: champ('code'),
            clientId: champ('client_id'),
            redirectUri: champ('redirect_uri'),
            codeVerifier: champ('code_verifier'),
          }),
          { headers: SANS_CACHE },
        )
      case 'refresh_token':
        return Response.json(
          await rafraichir({ refreshToken: champ('refresh_token'), clientId: champ('client_id') }),
          { headers: SANS_CACHE },
        )
      default:
        return erreur(new ErreurOAuth('unsupported_grant_type', 'Type de demande non pris en charge.'))
    }
  } catch (e) {
    if (e instanceof ErreurOAuth) return erreur(e)
    throw e
  }
}

function erreur(e: ErreurOAuth): Response {
  return Response.json({ error: e.code, error_description: e.message }, { status: e.status, headers: SANS_CACHE })
}

export const OPTIONS = preflight
