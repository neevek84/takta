import { redirect } from 'next/navigation'
import { requireUser } from '@/auth'
import { prisma } from '@/db/client'
import { Banner } from '@/components/ui/Banner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { adresseDeRetour, verifierDemande } from '@/services/mcp/oauth'
import { repondre } from './actions'

export const dynamic = 'force-dynamic'

/**
 * L'écran de consentement OAuth : claude.ai (ou Claude Code) demande à agir
 * sur les CRA de la personne connectée.
 *
 * L'hôte de l'adresse de retour est affiché en clair, comme l'exige la
 * spécification MCP : c'est lui qui recevra l'accès.
 */
export default async function AutoriserPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const user = await requireUser()
  const p = await searchParams
  const v = await verifierDemande(p)

  if (!v.ok && v.renvoyable) {
    redirect(adresseDeRetour(v.redirectUri, { error: v.erreur, error_description: v.message, state: v.state }))
  }

  const compte = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { email: true },
  })

  return (
    <main className="mx-auto mt-24 w-full max-w-md px-4">
      <img src="/takta.svg" alt="" aria-hidden="true" className="mb-6 h-9 w-auto" />
      <h1 className="mb-6 text-xl font-semibold">Autoriser un assistant</h1>
      {!v.ok ? (
        <Banner tone="danger">{v.message} Relancez la connexion depuis l’assistant.</Banner>
      ) : (
        <Card>
          <p className="mb-3">
            <strong>{v.demande.nomClient}</strong> demande à accéder à Takta au nom de{' '}
            <strong>{compte.email}</strong>.
          </p>
          <p className="mb-3 text-sm text-muted">
            Il pourra lire vos prestations, vos saisies et vos CRA, saisir du temps et générer des
            CRA brouillons. Il ne pourra ni envoyer un CRA au client, ni le valider.
          </p>
          <p className="mb-4 text-sm">
            L’accès sera remis à <strong>{new URL(v.demande.redirectUri).host}</strong>.
          </p>
          {['localhost', '127.0.0.1'].includes(new URL(v.demande.redirectUri).hostname) && (
            <div className="mb-4">
              <Banner tone="warning">
                L’accès part vers un programme de cet ordinateur (Claude Code, par exemple).
                N’autorisez que si vous venez de lancer cette connexion vous-même.
              </Banner>
            </div>
          )}
          <form action={repondre} className="flex gap-3">
            {Object.entries(p).map(([nom, valeur]) =>
              valeur === undefined ? null : (
                <input key={nom} type="hidden" name={nom} value={valeur} />
              ),
            )}
            <Button type="submit" name="decision" value="autoriser" variant="primary">
              Autoriser
            </Button>
            <Button type="submit" name="decision" value="refuser">
              Refuser
            </Button>
          </form>
        </Card>
      )}
    </main>
  )
}
