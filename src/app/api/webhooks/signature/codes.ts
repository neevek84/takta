/** Le statut HTTP rendu au prestataire pour chaque refus du webhook. */
export const CODES: Record<string, number> = {
  SIGNATURE_INVALIDE: 401,
  CHARGE_ILLISIBLE: 400,
  // Une référence inconnue n'est pas une erreur du prestataire : on accuse
  // réception pour qu'il cesse de réessayer, sans rien révéler de ce qui
  // existe ou non de notre côté.
  LIEN_INCONNU: 202,
  // Le prestataire réessaiera : c'est exactement ce qu'on veut, l'état n'a
  // pas pu être relu.
  PRESTATAIRE_INJOIGNABLE: 503,
}
