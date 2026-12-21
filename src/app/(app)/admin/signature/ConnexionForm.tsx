'use client'

import { useActionState, useState } from 'react'
import { Banner } from '@/components/ui/Banner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Field } from '@/components/ui/Field'
import type { Provenance } from '@/services/signature/reglages'
import { deconnecterSignature, enregistrerSignature, type ConnexionSignatureState } from './actions'

/** La provenance, en toutes lettres : c'est elle qui dit quoi corriger, et où. */
export const LIBELLE_PROVENANCE: Record<Provenance, string> = {
  ecran: 'saisie sur cet écran',
  env: "variables d'environnement",
  aucune: 'aucune',
}

/** Ce que le formulaire sait d'un outil du catalogue : de quoi étiqueter ses champs. */
export interface ChoixPrestataire {
  id: string
  libelle: string
  /** Takta lui-même : rien à saisir */
  integre?: boolean
  champs: {
    baseUrl: { libelle: string; aide: string; exemple?: string }
    apiKey: { libelle: string; aide: string }
  }
}

/**
 * Le formulaire de l'outil de signature : son choix dans le catalogue, son
 * instance et sa clé.
 *
 * Il ne reçoit **aucun secret** : la clé se saisit, elle ne se relit jamais,
 * et le champ repart vide à chaque rendu. Laissé vide, il conserve la clé
 * enregistrée — corriger une URL n'oblige pas à ressaisir ce qu'on ne voit pas.
 */
export function ConnexionForm({
  prestataires,
  prestataire,
  baseUrl,
  provenance,
  enregistreLe,
  ligne = false,
  illisible = false,
}: {
  prestataires: ChoixPrestataire[]
  /** l'outil en vigueur, ou celui proposé par défaut */
  prestataire: string
  baseUrl: string
  provenance: Provenance
  enregistreLe: Date | null
  /** un réglage existe à l'écran, lisible ou non */
  ligne?: boolean
  /** ce réglage existe mais ne se déchiffre plus */
  illisible?: boolean
}) {
  const [state, formAction, enCours] = useActionState<ConnexionSignatureState, FormData>(
    enregistrerSignature,
    null,
  )
  const [choisi, setChoisi] = useState(prestataire)
  const outil = prestataires.find((p) => p.id === choisi) ?? prestataires[0]!
  // Une clé enregistrée ne se conserve que pour le même outil.
  const cleEnregistree = provenance === 'ecran' && choisi === prestataire
  const integreEnVigueur = provenance === 'ecran' && prestataires.find((p) => p.id === prestataire)?.integre === true

  return (
    <Card title="Outil de signature">
      <p className="mb-3 text-sm text-ink">
        Configuration en vigueur : <strong>{LIBELLE_PROVENANCE[provenance]}</strong>.
      </p>
      <p className="mb-3 text-sm text-muted">
        {provenance === 'env'
          ? "Les variables DOCUMENSO_URL et DOCUMENSO_API_KEY servent de repli. Un réglage enregistré ici l'emporte sur elles."
          : provenance === 'aucune'
            ? 'Sans outil, Takta est en mode manuel : le PDF se télécharge, les transitions du CRA sont manuelles, et le PDF signé par tout autre moyen se dépose sur l’écran du CRA.'
            : integreEnVigueur
              ? 'Signature intégrée : le client approuve sur la page de son lien, après le code reçu par courriel. Aucun prestataire, aucune clé.'
              : "La clé d'API est chiffrée au repos et n'est jamais réaffichée."}
      </p>
      {illisible && (
        <div className="mb-3">
          <Banner tone="warning" title="Réglage enregistré illisible">
            Le réglage enregistré sur cet écran ne peut plus être déchiffré (la clé de chiffrement a
            changé) : il n'est pas en vigueur. Ressaisissez la clé d'API, ou déconnectez-le.
          </Banner>
        </div>
      )}
      {cleEnregistree && enregistreLe !== null && (
        <p className="mb-3 text-sm text-muted">
          Enregistrée le{' '}
          <time dateTime={enregistreLe.toISOString()}>
            {enregistreLe.toISOString().slice(0, 10)}
          </time>
          .
        </p>
      )}

      <form action={formAction} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-ink">
          Outil
          <select
            name="prestataire"
            value={choisi}
            onChange={(e) => setChoisi(e.target.value)}
            className="touch-target rounded-md border border-rule bg-surface px-3 text-ink"
          >
            {prestataires.map((p) => (
              <option key={p.id} value={p.id}>
                {p.libelle}
              </option>
            ))}
          </select>
        </label>
        {outil.integre === true ? (
          <p className="max-w-xl text-sm text-muted">
            Le client approuve le CRA sur la page de son lien : une case à cocher, son nom, et s’il le veut sa
            signature dessinée. Takta produit le PDF signé avec une page de preuve. C’est une signature
            électronique simple (eIDAS, art. 25). SMTP est requis pour le code du client.
          </p>
        ) : (
          <>
            <Field
              key={`url-${outil.id}`}
              label={outil.champs.baseUrl.libelle}
              name="baseUrl"
              // Une URL venue de l'environnement ne se préremplit pas : l'enregistrer
              // telle quelle la ferait passer à l'écran sans qu'on l'ait voulu.
              defaultValue={cleEnregistree ? baseUrl : ''}
              placeholder={outil.champs.baseUrl.exemple}
              inputMode="url"
              hint={outil.champs.baseUrl.aide !== '' ? outil.champs.baseUrl.aide : undefined}
              className="w-80"
            />
            <Field
              key={`cle-${outil.id}`}
              label={outil.champs.apiKey.libelle}
              name="apiKey"
              type="password"
              autoComplete="off"
              // Aucune `defaultValue` : la saisie repart vide, toujours.
              hint={
                cleEnregistree
                  ? 'Une clé est enregistrée : laisser vide pour conserver.'
                  : outil.champs.apiKey.aide !== ''
                    ? outil.champs.apiKey.aide
                    : undefined
              }
              className="w-64"
            />
          </>
        )}
        <Button type="submit" variant="primary" loading={enCours}>
          {enCours ? 'Enregistrement' : 'Enregistrer'}
        </Button>
      </form>

      {state !== null && state.ok && (
        <div className="mt-3">
          <Banner tone="success">{state.message}</Banner>
        </div>
      )}
      {state !== null && !state.ok && (
        <div className="mt-3">
          <Banner tone="danger" title="Le réglage n'a pas été enregistré">
            <ul className="list-disc pl-5">
              {state.erreurs.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Banner>
        </div>
      )}

      {(cleEnregistree || ligne) && (
        <form action={deconnecterSignature} className="mt-3">
          <Button type="submit" variant="danger">
            Déconnecter
          </Button>
        </form>
      )}
    </Card>
  )
}
