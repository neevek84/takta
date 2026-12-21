/**
 * Type d'entité utilisé dans `ExternalLink` pour un CRA.
 *
 * **Réexporté, jamais redéfini.** Le plan du lot 3 posait ici une constante
 * neuve valant `'CRA'` ; le dépôt en portait déjà une valant `'Cra'`
 * (`src/core/sync/policy.ts`), utilisée par la file de synchronisation et le
 * push Dolibarr. Deux constantes homonymes de valeurs différentes sur la même
 * colonne d'une même table sont exactement le piège que la documentation de
 * `core/sync/policy` décrit : « un gestionnaire qui refuse "CRA" quand la file
 * dépose "Cra" ne lève rien, il abandonne la ligne ». Une seule valeur existe
 * donc, et ce fichier n'en est que la porte d'entrée locale.
 */
export { ENTITY_CRA } from '@/core/sync/policy'

/** Identifiant du premier prestataire implémenté. */
export const PROVIDER_DOCUMENSO = 'documenso'

/** Identifiant écrit dans `SignatureRequest.provider` pour un PDF signé déposé à la main. */
export const PROVIDER_MANUEL = 'manuel'

/**
 * Identifiant de la signature intégrée : Takta sert lui-même d'outil, sans
 * prestataire. Écrit dans `SignatureRequest.provider` comme les autres.
 */
export const PROVIDER_INTEGRE = 'takta'

/**
 * Le « jeton signataire » d'un envoi intégré. Il n'ouvre rien : il marque
 * seulement les liens client comme servant un envoi en cours, comme le jeton
 * d'un prestataire.
 */
export const JETON_INTEGRE = 'integre'
