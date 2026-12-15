import { handleSignatureWebhook } from '@/services/signature/webhook'
import { CODES } from './codes'


/**
 * Endpoint public, **authentifié par le secret `X-Documenso-Secret`** (ou un
 * HMAC `x-cra-signature`) et non par un jeton d'URL. La charge n'est qu'un
 * signal : l'état est relu chez le prestataire. Il n'a pas de session : il est
 * sorti du matcher du middleware.
 *
 * Le corps est lu en texte brut avant tout : un HMAC porte sur les octets
 * reçus, pas sur le résultat d'un aller-retour JSON qui réordonnerait les
 * clés.
 *
 * Ce fichier est un gestionnaire, rien de plus : il ne connaît ni Prisma, ni
 * la machine à états, ni Documenso. Toute la décision vit dans le service.
 */
export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text()
  const resultat = await handleSignatureWebhook({
    rawBody,
    secretHeader: request.headers.get('x-documenso-secret') ?? '',
    signatureHeader: request.headers.get('x-cra-signature') ?? '',
  })

  if (!resultat.ok) {
    return Response.json({ resultat: resultat.raison }, { status: CODES[resultat.raison] ?? 400 })
  }

  // Seul l'effet est rendu. L'identifiant interne du CRA reste chez nous : le
  // prestataire sait ce qu'il a livré, il n'a pas à apprendre nos clés.
  return Response.json({ resultat: resultat.effet }, { status: 200 })
}
