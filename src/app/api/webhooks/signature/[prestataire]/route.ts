import { prestataireParId } from '@/services/signature/catalogue'
import { handleSignatureWebhook } from '@/services/signature/webhook'
import { CODES } from '../codes'

/**
 * Le webhook d'un outil de signature du catalogue :
 * `/api/webhooks/signature/<outil>`. L'en-tête du secret partagé est celui que
 * l'outil déclare ; la charge est lue par son adaptateur.
 *
 * `/api/webhooks/signature`, sans outil, reste la route de Documenso : les
 * instances déjà déclarées chez lui n'ont rien à changer.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ prestataire: string }> },
): Promise<Response> {
  const { prestataire: id } = await params
  const prestataire = prestataireParId(id)
  // La signature intégrée n'a pas de webhook : personne ne doit pouvoir en livrer.
  if (prestataire === null || prestataire.integre === true) {
    return Response.json({ resultat: 'INCONNU' }, { status: 404 })
  }

  const rawBody = await request.text()
  const resultat = await handleSignatureWebhook({
    rawBody,
    prestataire: prestataire.id,
    secretHeader: request.headers.get(prestataire.webhook.enteteSecret) ?? '',
    signatureHeader: request.headers.get('x-cra-signature') ?? '',
  })

  if (!resultat.ok) {
    return Response.json({ resultat: resultat.raison }, { status: CODES[resultat.raison] ?? 400 })
  }
  return Response.json({ resultat: resultat.effet }, { status: 200 })
}
