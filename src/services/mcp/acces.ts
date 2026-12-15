import { timingSafeEqual } from 'node:crypto'
import { prisma } from '@/db/client'

/**
 * La porte du serveur MCP.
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
export type AccesMcp =
  | { ok: true; userId: string }
  | { ok: false; response: Response }

export async function ouvrirAccesMcp(request: Request): Promise<AccesMcp> {
  const attendu = process.env.CRA_MCP_TOKEN ?? ''
  if (attendu === '') {
    // Défaut sûr, comme l'API d'événements : mal configuré, c'est fermé.
    return refus(503, "Le serveur MCP n'est pas configuré (variable d'environnement CRA_MCP_TOKEN).")
  }

  const brut = request.headers.get('authorization') ?? ''
  const fourni = brut.startsWith('Bearer ') ? brut.slice('Bearer '.length) : ''
  if (!egalATempsConstant(fourni, attendu)) return refus(401, 'Jeton invalide.')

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

function refus(status: number, erreur: string): AccesMcp {
  return {
    ok: false,
    response: Response.json(
      { erreur },
      { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {} },
    ),
  }
}

function egalATempsConstant(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}
