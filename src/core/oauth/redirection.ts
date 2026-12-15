import { createHash } from 'node:crypto'

/**
 * Les adresses de retour qu'un client OAuth peut inscrire.
 *
 * **Une liste fermée, pas « toute adresse https ».** L'inscription est
 * ouverte à n'importe qui (RFC 7591) : sans filtre, un tiers inscrirait son
 * propre site comme retour, enverrait le lien d'autorisation au porteur, et
 * recevrait le code au premier clic distrait sur « Autoriser ». Les seuls
 * clients que cet outil sert sont Claude — ses applications hébergées et
 * Claude Code en local.
 */
const RETOURS_HEBERGES = new Set([
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
])

/** Boucle locale (RFC 8252) : Claude Code écoute sur un port éphémère. */
function boucleLocale(u: URL): boolean {
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
}

export function retourAdmis(brut: string): boolean {
  if (RETOURS_HEBERGES.has(brut)) return true
  let u: URL
  try {
    u = new URL(brut)
  } catch {
    return false
  }
  return boucleLocale(u) && u.username === '' && u.password === '' && u.hash === ''
}

/**
 * L'adresse de retour demandée correspond-elle à une adresse inscrite ?
 * Exacte, sauf le port d'une boucle locale, qui change à chaque session.
 */
export function retourCorrespond(demande: string, inscrits: readonly string[]): boolean {
  if (inscrits.includes(demande)) return true
  let d: URL
  try {
    d = new URL(demande)
  } catch {
    return false
  }
  if (!boucleLocale(d)) return false
  return inscrits.some((i) => {
    try {
      const u = new URL(i)
      return boucleLocale(u) && u.hostname === d.hostname && u.pathname === d.pathname
    } catch {
      return false
    }
  })
}

/** PKCE S256 : BASE64URL(SHA256(verifier)) === challenge. */
export function pkceValide(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false
  return createHash('sha256').update(verifier).digest('base64url') === challenge
}

export function empreinte(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}
