import { randomBytes } from 'node:crypto'
import { prisma } from '@/db/client'
import { empreinte, pkceValide, retourAdmis, retourCorrespond } from '@/core/oauth/redirection'

/**
 * Le serveur d'autorisation OAuth 2.1 du serveur MCP — ce qu'il faut à
 * claude.ai pour s'y connecter comme connecteur personnalisé.
 *
 * Clients publics inscrits par eux-mêmes (RFC 7591), PKCE S256 obligatoire,
 * jeton d'accès d'une heure, jeton de rafraîchissement tournant. La personne
 * consent depuis sa session Takta : le jeton porte **son** compte, sans
 * `CRA_MCP_UTILISATEUR`.
 */

export const DUREE_CODE_MS = 10 * 60_000
export const DUREE_ACCES_S = 3600
export const DUREE_RAFRAICHISSEMENT_MS = 90 * 86_400_000

function secret(octets = 32): string {
  return randomBytes(octets).toString('base64url')
}

export class ErreurOAuth extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

// ── Inscription (RFC 7591) ───────────────────────────────────────────────

/**
 * L'inscription est ouverte à tout Internet : sans plafond, un script
 * remplirait la base. Un client qui n'a obtenu aucun code dans l'heure est
 * retiré, et au-delà du plafond on refuse.
 */
export const PLAFOND_CLIENTS = 100
const CLIENT_ABANDONNE_MS = 3600_000

async function purgerClientsInutilises(): Promise<void> {
  const utiles = await prisma.oAuthCode.findMany({ select: { clientId: true }, distinct: ['clientId'] })
  const actifs = await prisma.oAuthJeton.findMany({ select: { clientId: true }, distinct: ['clientId'] })
  await prisma.oAuthClient.deleteMany({
    where: {
      createdAt: { lt: new Date(Date.now() - CLIENT_ABANDONNE_MS) },
      clientId: { notIn: [...utiles, ...actifs].map((c) => c.clientId) },
    },
  })
}

/** Codes expirés et accès morts depuis longtemps : rien à garder. */
async function purgerExpires(): Promise<void> {
  const maintenant = new Date()
  await prisma.oAuthCode.deleteMany({ where: { expiresAt: { lt: maintenant } } })
  await prisma.oAuthJeton.deleteMany({
    where: {
      OR: [
        { refreshExpiresAt: { lt: maintenant } },
        { revokedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } },
      ],
    },
  })
}

export async function inscrireClient(meta: unknown): Promise<{
  client_id: string
  client_name: string
  redirect_uris: string[]
  client_id_issued_at: number
  grant_types: string[]
  response_types: string[]
  token_endpoint_auth_method: 'none'
}> {
  const m = (typeof meta === 'object' && meta !== null ? meta : {}) as Record<string, unknown>
  const retours = Array.isArray(m.redirect_uris) ? m.redirect_uris.filter((r) => typeof r === 'string') : []
  if (retours.length === 0) {
    throw new ErreurOAuth('invalid_redirect_uri', 'Au moins une adresse de retour est requise.')
  }
  const refusee = retours.find((r) => !retourAdmis(r))
  if (refusee !== undefined) {
    throw new ErreurOAuth('invalid_redirect_uri', `Adresse de retour non admise : ${refusee}`)
  }
  await purgerClientsInutilises()
  if ((await prisma.oAuthClient.count()) >= PLAFOND_CLIENTS) {
    throw new ErreurOAuth('temporarily_unavailable', 'Trop de clients inscrits. Réessayer plus tard.', 503)
  }

  const nom = typeof m.client_name === 'string' && m.client_name.trim() !== '' ? m.client_name.trim().slice(0, 100) : 'Client MCP'

  const client = await prisma.oAuthClient.create({
    data: { clientId: `takta-${secret(18)}`, nom, redirectUris: JSON.stringify(retours) },
  })
  return {
    client_id: client.clientId,
    client_name: client.nom,
    redirect_uris: retours,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }
}

// ── Autorisation ─────────────────────────────────────────────────────────

export interface DemandeAutorisation {
  clientId: string
  nomClient: string
  redirectUri: string
  codeChallenge: string
  state: string | null
}

/**
 * Vérifie une demande d'autorisation **avant** d'afficher l'écran de
 * consentement. `null` : la demande ne peut même pas être renvoyée au client
 * (client ou adresse de retour inconnus) — on l'affiche, on ne redirige pas.
 */
export async function verifierDemande(p: Record<string, string | undefined>): Promise<
  | { ok: true; demande: DemandeAutorisation }
  | { ok: false; renvoyable: false; message: string }
  | { ok: false; renvoyable: true; redirectUri: string; state: string | null; erreur: string; message: string }
> {
  const client =
    p.client_id === undefined
      ? null
      : await prisma.oAuthClient.findUnique({ where: { clientId: p.client_id } })
  if (client === null) return { ok: false, renvoyable: false, message: 'Client OAuth inconnu.' }

  const inscrits = JSON.parse(client.redirectUris) as string[]
  const redirectUri = p.redirect_uri ?? (inscrits.length === 1 ? inscrits[0]! : '')
  if (!retourCorrespond(redirectUri, inscrits)) {
    return { ok: false, renvoyable: false, message: 'Adresse de retour non inscrite pour ce client.' }
  }

  const state = p.state ?? null
  const renvoi = (erreur: string, message: string) =>
    ({ ok: false, renvoyable: true, redirectUri, state, erreur, message }) as const

  if (p.response_type !== 'code') return renvoi('unsupported_response_type', 'Seul « code » est pris en charge.')
  if (p.code_challenge === undefined || p.code_challenge === '') {
    return renvoi('invalid_request', 'PKCE est obligatoire.')
  }
  if (p.code_challenge_method !== 'S256') return renvoi('invalid_request', 'Seul PKCE S256 est pris en charge.')

  return {
    ok: true,
    demande: {
      clientId: client.clientId,
      nomClient: client.nom,
      redirectUri,
      codeChallenge: p.code_challenge,
      state,
    },
  }
}

/** Le consentement donné : un code, rendu au client par son adresse de retour. */
export async function accorderCode(userId: string, d: DemandeAutorisation): Promise<string> {
  const code = secret()
  await prisma.oAuthCode.create({
    data: {
      codeHash: empreinte(code),
      clientId: d.clientId,
      userId,
      redirectUri: d.redirectUri,
      codeChallenge: d.codeChallenge,
      expiresAt: new Date(Date.now() + DUREE_CODE_MS),
    },
  })
  return code
}

export function adresseDeRetour(
  redirectUri: string,
  params: Record<string, string | null>,
): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v !== null) u.searchParams.set(k, v)
  return u.toString()
}

// ── Jetons ───────────────────────────────────────────────────────────────

export interface ReponseJeton {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
}

async function emettre(clientId: string, userId: string): Promise<ReponseJeton> {
  await purgerExpires()
  const acces = secret()
  const rafraichissement = secret()
  await prisma.oAuthJeton.create({
    data: {
      accessHash: empreinte(acces),
      refreshHash: empreinte(rafraichissement),
      clientId,
      userId,
      accessExpiresAt: new Date(Date.now() + DUREE_ACCES_S * 1000),
      refreshExpiresAt: new Date(Date.now() + DUREE_RAFRAICHISSEMENT_MS),
    },
  })
  return {
    access_token: acces,
    token_type: 'Bearer',
    expires_in: DUREE_ACCES_S,
    refresh_token: rafraichissement,
  }
}

export async function echangerCode(p: {
  code?: string
  clientId?: string
  redirectUri?: string
  codeVerifier?: string
}): Promise<ReponseJeton> {
  if (!p.code || !p.clientId || !p.codeVerifier) {
    throw new ErreurOAuth('invalid_request', 'code, client_id et code_verifier sont requis.')
  }
  const ligne = await prisma.oAuthCode.findUnique({ where: { codeHash: empreinte(p.code) } })
  const invalide = new ErreurOAuth('invalid_grant', 'Code invalide, expiré ou déjà utilisé.')
  if (ligne === null || ligne.clientId !== p.clientId) throw invalide

  // Consommé avant tout contrôle : un code rejoué ne sert jamais deux fois,
  // même quand la première tentative échoue sur le vérificateur.
  const consomme = await prisma.oAuthCode.updateMany({
    where: { id: ligne.id, usedAt: null },
    data: { usedAt: new Date() },
  })
  if (consomme.count === 0) throw invalide
  if (ligne.expiresAt.getTime() < Date.now()) throw invalide
  if (p.redirectUri !== undefined && p.redirectUri !== ligne.redirectUri) throw invalide
  if (!pkceValide(p.codeVerifier, ligne.codeChallenge)) throw invalide

  const user = await prisma.user.findUnique({ where: { id: ligne.userId }, select: { disabled: true } })
  if (user === null || user.disabled) throw invalide

  return emettre(ligne.clientId, ligne.userId)
}

export async function rafraichir(p: { refreshToken?: string; clientId?: string }): Promise<ReponseJeton> {
  if (!p.refreshToken) throw new ErreurOAuth('invalid_request', 'refresh_token est requis.')
  const invalide = new ErreurOAuth('invalid_grant', 'Jeton de rafraîchissement invalide ou expiré.')

  const ligne = await prisma.oAuthJeton.findUnique({ where: { refreshHash: empreinte(p.refreshToken) } })
  if (ligne === null) throw invalide
  if (p.clientId !== undefined && p.clientId !== ligne.clientId) throw invalide

  // Rotation : l'ancien couple meurt dans le même geste. Un jeton de
  // rafraîchissement volé et rejoué après coup ne trouve plus rien.
  const revoque = await prisma.oAuthJeton.updateMany({
    where: { id: ligne.id, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
    data: { revokedAt: new Date() },
  })
  if (revoque.count === 0) {
    // Un jeton déjà tourné qui revient, hors du délai d'une simple reprise
    // réseau : quelqu'un d'autre le détient. Toute la lignée de ce client
    // pour ce compte tombe (OAuth 2.1, §4.3.1) ; la personne reconnecte.
    if (ligne.revokedAt !== null && Date.now() - ligne.revokedAt.getTime() > DELAI_REPRISE_MS) {
      await prisma.oAuthJeton.updateMany({
        where: { clientId: ligne.clientId, userId: ligne.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    }
    throw invalide
  }

  const user = await prisma.user.findUnique({ where: { id: ligne.userId }, select: { disabled: true } })
  if (user === null || user.disabled) throw invalide

  return emettre(ligne.clientId, ligne.userId)
}

/** Une reprise réseau rejoue le même rafraîchissement dans la minute. */
const DELAI_REPRISE_MS = 60_000

// ── Accès accordés ───────────────────────────────────────────────────────

/** Les assistants qui détiennent un accès vivant pour ce compte. */
export async function accesActifs(userId: string): Promise<Array<{ nom: string; depuis: Date }>> {
  const jetons = await prisma.oAuthJeton.findMany({
    where: { userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
    select: { clientId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  })
  const clients = await prisma.oAuthClient.findMany({
    where: { clientId: { in: [...new Set(jetons.map((j) => j.clientId))] } },
    select: { clientId: true, nom: true },
  })
  const nomDe = new Map(clients.map((c) => [c.clientId, c.nom]))
  const vus = new Set<string>()
  const out: Array<{ nom: string; depuis: Date }> = []
  for (const j of jetons) {
    if (vus.has(j.clientId)) continue
    vus.add(j.clientId)
    out.push({ nom: nomDe.get(j.clientId) ?? 'Client MCP', depuis: j.createdAt })
  }
  return out
}

/** Coupe tous les accès OAuth accordés par ce compte. */
export async function revoquerAcces(userId: string): Promise<number> {
  const r = await prisma.oAuthJeton.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  return r.count
}

/** Le compte que porte un jeton d'accès, ou `null`. */
export async function compteDuJeton(acces: string): Promise<string | null> {
  if (acces === '') return null
  const ligne = await prisma.oAuthJeton.findUnique({
    where: { accessHash: empreinte(acces) },
    select: { userId: true, revokedAt: true, accessExpiresAt: true, user: { select: { disabled: true } } },
  })
  if (ligne === null || ligne.revokedAt !== null) return null
  if (ligne.accessExpiresAt.getTime() < Date.now()) return null
  if (ligne.user.disabled) return null
  return ligne.userId
}

// ── Métadonnées ──────────────────────────────────────────────────────────

export const CHEMIN_MCP = '/api/mcp'
export const CHEMIN_METADONNEES_RESSOURCE = '/.well-known/oauth-protected-resource'

export function metadonneesRessource(origine: string) {
  return {
    resource: `${origine}${CHEMIN_MCP}`,
    authorization_servers: [origine],
    bearer_methods_supported: ['header'],
    resource_name: 'Takta',
  }
}

export function metadonneesServeur(origine: string) {
  return {
    issuer: origine,
    authorization_endpoint: `${origine}/oauth/autoriser`,
    token_endpoint: `${origine}/api/oauth/token`,
    registration_endpoint: `${origine}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
  }
}
