import { timingSafeEqual } from 'node:crypto'
import { prisma } from '@/db/client'
import { origineDe } from './http'
import { compteDuJeton, CHEMIN_MCP, CHEMIN_METADONNEES_RESSOURCE } from './oauth'

/**
 * La porte du serveur MCP. Deux clés : un jeton OAuth (claude.ai), ou le
 * jeton fixe `CRA_MCP_TOKEN` (Claude Desktop, Claude Code).
 *
 * **Un jeton à lui, pas `CRA_API_TOKEN`.** Le jeton d'API authentifie
 * l'instance auprès d'un intégrateur (n8n lit le journal) et ne porte aucune
 * personne. Le serveur MCP, lui, saisit du temps et génère des CRA : il agit
 * **au nom de quelqu'un**. Lui prêter le jeton d'API donnerait à n8n le droit
 * d'écrire dans la saisie, ce que personne n'a décidé.
 *
 * **Qui agit ?** `CRA_MCP_UTILISATEUR` (une adresse de connexion). Vide, et un
 * seul compte actif : c'est lui — le cas de l'immense majorité des
 * installations, mono-consultant. Vide avec plusieurs comptes : on refuse
 * plutôt que de deviner.
 */
export const LONGUEUR_MIN_JETON = 32

export type AccesMcp =
  | { ok: true; userId: string }
  | { ok: false; response: Response }

export async function ouvrirAccesMcp(request: Request): Promise<AccesMcp> {
  const brut = request.headers.get('authorization') ?? ''
  const fourni = brut.startsWith('Bearer ') ? brut.slice('Bearer '.length) : ''

  // 1. Un jeton OAuth : claude.ai, après consentement depuis une session
  //    Takta. Il porte son compte.
  const compte = await compteDuJeton(fourni)
  if (compte !== null) return { ok: true, userId: compte }

  // 2. Le jeton fixe : Claude Desktop, Claude Code. Fermé tant qu'il est vide.
  // Un jeton court se devine : en dessous de 32 caractères, il est tenu pour
  // absent (`openssl rand -hex 32` en donne 64).
  const attendu = process.env.CRA_MCP_TOKEN ?? ''
  if (attendu.length < LONGUEUR_MIN_JETON || !egalATempsConstant(fourni, attendu)) {
    // Un 401 qui désigne les métadonnées : c'est ce qui lance la connexion
    // OAuth chez claude.ai.
    return nonAutorise(request)
  }

  const email = (process.env.CRA_MCP_UTILISATEUR ?? '').trim().toLowerCase()
  if (email !== '') {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, disabled: true },
    })
    if (user === null || user.disabled) {
      return refus(503, 'Le compte désigné par CRA_MCP_UTILISATEUR est introuvable ou désactivé.')
    }
    return { ok: true, userId: user.id }
  }

  const actifs = await prisma.user.findMany({
    where: { disabled: false },
    select: { id: true },
    take: 2,
  })
  if (actifs.length !== 1) {
    return refus(
      503,
      'Plusieurs comptes actifs : renseigner CRA_MCP_UTILISATEUR avec l’adresse du compte au nom duquel le serveur MCP agit.',
    )
  }
  return { ok: true, userId: actifs[0]!.id }
}

function nonAutorise(request: Request): AccesMcp {
  const metadonnees = `${origineDe(request)}${CHEMIN_METADONNEES_RESSOURCE}${CHEMIN_MCP}`
  return {
    ok: false,
    response: Response.json(
      { erreur: 'Jeton absent ou invalide.' },
      {
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer realm="takta", resource_metadata="${metadonnees}"`,
        },
      },
    ),
  }
}

function refus(status: number, erreur: string): AccesMcp {
  return {
    ok: false,
    response: Response.json(
      { erreur },
      { status },
    ),
  }
}

function egalATempsConstant(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}
