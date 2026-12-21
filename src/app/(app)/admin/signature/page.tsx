import { headers } from 'next/headers'
import { accesAdministration } from '@/auth'
import { AccesRefuse } from '@/components/ui/AccesRefuse'
import { Banner } from '@/components/ui/Banner'
import { Card } from '@/components/ui/Card'
import { PageShell } from '@/components/ui/PageShell'
import { originePublique } from '@/core/http/origine'
import { PRESTATAIRES, prestataireParId } from '@/services/signature/catalogue'
import { PROVIDER_DOCUMENSO } from '@/services/signature/constants'
import { vueReglagesSignature } from '@/services/signature/reglages'
import { ConnexionForm } from './ConnexionForm'
import { SecretWebhook } from './SecretWebhook'
import { TestConnexion } from './TestConnexion'

/**
 * Le chemin de la route qui reçoit les livraisons d'un outil. Documenso garde
 * la route historique : les instances déjà déclarées chez lui n'ont rien à
 * changer.
 */
function cheminWebhook(id: string): string {
  return id === PROVIDER_DOCUMENSO ? '/api/webhooks/signature' : `/api/webhooks/signature/${id}`
}

/**
 * L'écran par lequel la signature électronique se configure **et se
 * vérifie** : l'instance Documenso et sa clé, le secret du webhook, et l'URL
 * à déclarer chez Documenso.
 *
 * Les variables d'environnement restent un repli, pour les instances réglées
 * avant cet écran ; ce qui s'enregistre ici l'emporte, et l'écran dit lequel
 * des deux est en vigueur. Rien de tout cela n'est obligatoire : sans
 * instance, le PDF se télécharge et les transitions restent manuelles.
 */
export default async function AdminSignaturePage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; tone?: string }>
}) {
  // Le verdict **avant** tout service : rien de ce que cette page allait
  // lire n'est lu si l'accès est refusé.
  const { autorise, user } = await accesAdministration()
  if (!autorise) return <AccesRefuse role={user.role} />
  const { message, tone } = await searchParams
  // Rien ne se fait passer pour une réussite : une tonalité absente ou forgée
  // retombe sur l'avertissement.
  const toneMessage = tone === 'success' ? 'success' : tone === 'danger' ? 'danger' : 'warning'

  const [vue, origine] = await Promise.all([vueReglagesSignature(), origineDeLaRequete()])
  // L'outil dont on montre le webhook : celui en vigueur, sinon le premier du
  // catalogue, que le formulaire propose par défaut.
  const outil = prestataireParId(vue.connexion.prestataire ?? '') ?? PRESTATAIRES[0]!
  const chemin = cheminWebhook(outil.id)
  const urlWebhook = origine === '' ? '' : `${origine}${chemin}`
  const choix = PRESTATAIRES.map((p) => ({ id: p.id, libelle: p.libelle, champs: p.champs, integre: p.integre }))

  return (
    <PageShell title="Administration · Signature">
      {message !== undefined && (
        <div className="mb-6">
          <Banner tone={toneMessage}>{message}</Banner>
        </div>
      )}

      <ConnexionForm
        prestataires={choix}
        prestataire={outil.id}
        // Une URL venue de l'environnement ne descend pas au client : il ne
        // la préremplit pas, elle n'a rien à y faire.
        baseUrl={vue.connexion.provenance === 'env' ? '' : vue.connexion.baseUrl}
        provenance={vue.connexion.provenance}
        enregistreLe={vue.connexion.enregistreLe}
        ligne={vue.connexion.ligne}
        illisible={vue.connexion.illisible}
      />

      {/* La signature intégrée ne reçoit aucun webhook : rien à déclarer nulle part. */}
      {outil.integre !== true && (
        <Card title={`Webhook à déclarer dans ${outil.libelle}`} className="mt-6">
          <p className="mb-3 text-sm text-muted">{outil.webhook.aide}</p>
          {urlWebhook === '' ? (
            <Banner tone="warning" title="L’adresse publique n’a pas pu être déterminée">
              <p>
                Composez l’URL à la main : l’adresse de cette application, suivie de{' '}
                <code>{chemin}</code>.
              </p>
            </Banner>
          ) : (
            <p>
              {/* Sélectionnable d'un geste, sans bouton « copier » : le
                  presse-papiers exige un contexte sécurisé, absent en http local. */}
              <code className="block break-all rounded-md border border-rule bg-off px-3 py-2 text-sm text-ink">
                {urlWebhook}
              </code>
            </p>
          )}
          <p className="mt-3 text-sm text-ink">Événements à cocher :</p>
          <ul className="ml-5 list-disc text-sm text-ink">
            {outil.webhook.evenements.map((e) => (
              <li key={e}>
                <code>{e}</code>
              </li>
            ))}
          </ul>

          <SecretWebhook
            provenance={vue.webhook.provenance}
            genereLe={vue.webhook.genereLe}
            illisible={vue.webhook.illisible}
          />
        </Card>
      )}

      <TestConnexion />
    </PageShell>
  )
}

/**
 * L'origine publique de l'application : `AUTH_URL` si elle est déclarée,
 * sinon les en-têtes de la requête. Elle ne sert qu'à **afficher** l'URL à
 * recopier chez Documenso.
 */
async function origineDeLaRequete(): Promise<string> {
  const h = await headers()
  return originePublique(process.env.AUTH_URL, (nom) => h.get(nom))
}
