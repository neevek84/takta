import { originePublique } from '@/core/http/origine'

/** L'origine publique de l'instance, telle que claude.ai la voit. */
export function origineDe(request: Request): string {
  const declaree = originePublique(process.env.AUTH_URL, (nom) => request.headers.get(nom))
  return declaree !== '' ? declaree : new URL(request.url).origin
}

/**
 * Ces documents et ces deux points d'entrée sont lus par des clients, pas par
 * des pages de Takta : un inspecteur MCP les appelle depuis le navigateur.
 * Ils ne portent ni cookie ni donnée de session — l'origine ouverte ne livre
 * rien.
 */
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
} as const

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS })
}
