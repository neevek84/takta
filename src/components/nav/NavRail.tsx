'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { Button } from '@/components/ui/Button'
import {
  IconeCharge,
  IconeChevron,
  IconeCra,
  IconeMissions,
  IconeReglages,
  IconeSaisie,
  IconeTravail,
  type Icone,
} from '@/components/ui/icons'
import { cn } from '@/lib/cn'
import { LICENCE, SOURCE_URL, version } from '@/core/identite'

/**
 * Les quatre écrans du travail quotidien. Ce sont eux, et eux seuls, qui
 * deviennent des onglets sur téléphone : ce sont les seuls qu'on ouvre
 * plusieurs fois par jour.
 */
const TRAVAIL: { href: string; label: string; icone: Icone }[] = [
  { href: '/saisie', label: 'Saisie', icone: IconeSaisie },
  { href: '/charge', label: 'Charge', icone: IconeCharge },
  { href: '/missions', label: 'Missions', icone: IconeMissions },
  { href: '/cra', label: 'Suivi CRA', icone: IconeCra },
]

/**
 * Les écrans de réglage, rangés en quatre groupes repliables. `layout.test.tsx`
 * lit `src/app/(app)/admin/` pour exiger un lien par écran : un écran ajouté
 * doit trouver sa place dans l'un de ces groupes.
 *
 * « Mon profil » vient en tête, et il n'est pas sous `/admin/` : c'est le seul
 * que le consultant a le droit d'ouvrir, et ce qu'il porte n'appartient qu'à
 * lui. Les libellés restent ceux que la navigation affichait déjà : quatre
 * tests et l'habitude des utilisateurs les cherchent par ce nom-là.
 *
 * Le regroupement suit la refonte « Atelier » : ce qui me concerne, ce qui
 * règle mon activité, ce qui branche d'autres outils, et ce qu'on n'ouvre
 * qu'en cas de besoin.
 */
export const GROUPES_REGLAGES = [
  {
    id: 'moi',
    label: 'Moi',
    entrees: [
      { href: '/profil', label: 'Mon profil' },
      { href: '/admin/theme', label: 'Apparence' },
    ],
  },
  {
    id: 'activite',
    label: 'Mon activité',
    entrees: [{ href: '/admin/saisie', label: 'Règles de saisie' }],
  },
  {
    id: 'connexions',
    label: 'Connexions',
    entrees: [
      { href: '/admin/dolibarr', label: 'Dolibarr' },
      { href: '/admin/signature', label: 'Signature' },
      { href: '/admin/courriel', label: 'Courriel' },
      { href: '/admin/google', label: 'Google' },
    ],
  },
  {
    id: 'avance',
    label: 'Avancé',
    entrees: [
      { href: '/admin/sync', label: 'Synchro' },
      { href: '/admin/webhooks', label: 'Abonnements' },
      { href: '/admin/supervision', label: 'Supervision' },
      { href: '/admin/donnees', label: 'Données' },
      { href: '/admin/comptes', label: 'Comptes' },
    ],
  },
] as const

/** Le groupe de réglages auquel appartient la route, ou `null` hors des réglages. */
export function groupeDeLaRoute(pathname: string): string | null {
  for (const groupe of GROUPES_REGLAGES) {
    if (groupe.entrees.some((e) => estActif(pathname, e.href))) return groupe.id
  }
  return null
}

/**
 * La route courante active-t-elle cette entrée ?
 *
 * La comparaison part **du début** : `/saisie/2026-08` active « Saisie », mais
 * `/admin/saisie` ne l'active pas, alors que les deux finissent par le même
 * mot. Le séparateur est exigé pour que `/craie` n'active jamais `/cra`.
 */
export function estActif(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * Le point de rupture du rail, écrit une fois. `md` vaut 48rem chez Tailwind :
 * au-dessus, la navigation est un rail vertical ; en dessous, une barre basse.
 * La valeur sert aussi en JavaScript — l'état déplié du tiroir n'est pas le
 * même des deux côtés —, et deux écritures divergentes donneraient un rendu
 * qui ne correspond à aucun des deux.
 */
export const RAIL_MEDIA = '(min-width: 48rem)'

/**
 * L'état actif ne se dit jamais par la seule teinte : il porte un filet et une
 * graisse, et `aria-current="page"` le nomme. Le filet est latéral dans le
 * rail, et passe au sommet dans la barre basse — un flanc de 2 points entre
 * deux onglets côte à côte ne se rattache à aucun des deux.
 *
 * Le filet est en `accentDark`, tenu à 3:1 sur la page et sur la surface par
 * `NON_TEXT_PAIRS` — `accent` n'y est pas, et un repère non textuel invisible
 * ne repère rien.
 *
 * Le fond actif est `off`, et non `offStrong` : `link` sur `offStrong` n'est
 * pas un couple déclaré, et le balayage de `tokens.test.ts` le refuse — il a
 * refusé cette première écriture.
 *
 * **Sous `md`, le libellé passe sous l'icône.** Cinq entrées se partagent 375
 * points : posé à côté de l'icône, le libellé demandait 552 points de largeur
 * intrinsèque et se peignait hors de sa propre boîte de clic, sur l'onglet
 * voisin. Empilé, corps ramené à 10 points et rembourrage à un demi-pas, le
 * budget retombe à 329,5 points — mesuré par `NavRail.test.tsx`, pas supposé.
 * « Suivi CRA », le plus long des cinq libellés, y tient encore.
 */
function classesDuLien(actif: boolean, onglet = false): string {
  return cn(
    'touch-target flex w-full items-center gap-2 rounded-md px-3 text-sm',
    'border-l-2 transition-colors duration-150',
    // Les entrées du tiroir n'en sont pas : elles vivent dans un panneau de
    // 224 points, où le libellé a toute sa place et garde le dessin du rail.
    // Les empiler et les réduire à 10 points là aussi n'économiserait aucune
    // largeur et rendrait toutes ces lignes illisibles.
    onglet && 'max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:px-0.5 max-md:text-[10px]',
    onglet && 'max-md:border-l-0 max-md:border-t-2',
    actif
      ? cn('border-l-accent-dark bg-off font-medium text-link', onglet && 'max-md:border-t-accent-dark')
      : cn(
          'border-l-transparent text-muted hover:bg-off hover:text-ink',
          onglet && 'max-md:border-t-transparent',
        ),
  )
}

/**
 * La navigation de l'application : un rail vertical sur écran large, une barre
 * d'onglets basse sur téléphone.
 *
 * **C'est un seul jeu d'éléments, replacé par le CSS**, et non deux rendus
 * concurrents. Rendre le rail et la barre séparément doublerait chaque lien
 * dans le document : `getByRole('link', { name: 'Synchro' })` lèverait
 * « found multiple elements » alors même que l'écran, lui, serait correct.
 *
 * Chaque entrée porte son icône. Elles ne changent aucun nom accessible :
 * elles portent toutes `aria-hidden`, et c'est le texte du lien qui nomme.
 * Elles ne portent donc **aucune information à elles seules** — sur téléphone,
 * où la place manque, c'est le libellé qui reste, jamais l'inverse.
 */
export function NavRail({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const pathname = usePathname()
  const groupeCourant = groupeDeLaRoute(pathname)

  /**
   * Le rail a deux modes. **Travail** : les quatre écrans du quotidien, et
   * « Réglages » en bas. **Réglages** : un clic sur « Réglages » fait monter
   * les réglages dans le rail, et les quatre écrans du travail se replient en
   * une seule ligne, « Mon travail », qui se redéplie d'un clic.
   *
   * Sur téléphone, le même état ouvre le tiroir posé au-dessus de la barre
   * basse : les onglets du travail y restent visibles, rien ne se replie.
   *
   * L'état initial est `false` : le rendu serveur ne connaît pas l'écran, et
   * poser `true` y ferait clignoter le tiroir sur téléphone. L'effet ouvre le
   * mode réglages au premier rendu client, sur écran large, quand la route
   * est un écran de réglage — et le referme sur toute autre route.
   */
  const [ouvert, setOuvert] = useState(false)
  const [large, setLarge] = useState(false)
  /** « Mon travail » déplié pendant le mode réglages. */
  const [travailDeplie, setTravailDeplie] = useState(false)
  /** Les groupes dépliés : celui de la page ouverte, et ceux qu'on a ouverts. */
  const [deplies, setDeplies] = useState<ReadonlySet<string>>(
    () => new Set(groupeCourant === null ? [] : [groupeCourant]),
  )

  useEffect(() => {
    const estLarge = window.matchMedia(RAIL_MEDIA).matches
    setLarge(estLarge)
    setOuvert(estLarge && groupeCourant !== null)
    setTravailDeplie(false)
    setDeplies(new Set(groupeCourant === null ? [] : [groupeCourant]))
  }, [pathname, groupeCourant])

  const basculeGroupe = (id: string) =>
    setDeplies((avant) => {
      const apres = new Set(avant)
      if (apres.has(id)) apres.delete(id)
      else apres.add(id)
      return apres
    })

  // Le travail se replie seulement sur le rail, et seulement en mode réglages.
  const travailReplie = ouvert && !travailDeplie

  return (
    <div
      onKeyDown={(ev) => {
        // Échap referme le tiroir : sur téléphone c'est un panneau posé sur le
        // contenu, et le seul autre moyen de s'en défaire était de retrouver
        // le bouton qu'il recouvre à moitié.
        if (ev.key === 'Escape') setOuvert(false)
      }}
      className={cn(
        'fixed inset-x-0 bottom-0 z-20 flex items-stretch gap-1 border-t border-rule bg-surface px-2 py-1',
        'md:sticky md:top-0 md:h-dvh md:w-60 md:shrink-0 md:flex-col md:items-stretch md:gap-2 md:overflow-y-auto',
        'md:border-t-0 md:border-r md:px-3 md:py-4',
      )}
    >
      {/* Le logotype, sur écran large seulement : sur téléphone il coûterait
          la hauteur d'une cible tactile pour ne rien apprendre à personne. */}
      <div className="hidden md:mb-2 md:block md:px-2">
        <img src="/takta.svg" alt="" aria-hidden="true" className="h-6 w-auto" />
      </div>

      {/* Quatre parts contre une : les deux `<nav>` étaient tous deux
          `flex-1`, si bien que le seul bouton « Réglages » recevait autant de
          largeur que les quatre onglets du travail réunis — 41,4 points
          chacun, sous la cible tactile de 44 que ce lot s'engage à tenir. */}
      <nav aria-label="Travail" className="min-w-0 flex-[4] md:flex-none">
        {/* La ligne « Mon travail » n'existe que sur le rail, en mode
            réglages : sur téléphone, les onglets restent toujours visibles. */}
        {ouvert && (
          <button
            type="button"
            aria-expanded={travailDeplie}
            onClick={() => setTravailDeplie((etat) => !etat)}
            className={cn(
              'touch-target hidden w-full items-center gap-2 rounded-md bg-off px-3 text-sm font-medium text-ink md:flex',
              'hover:bg-off-strong',
            )}
          >
            <IconeTravail className="shrink-0" />
            <span className="flex-1 text-left">Mon travail</span>
            <IconeChevron
              className={cn('shrink-0 text-muted transition-transform', travailDeplie && 'rotate-90')}
            />
          </button>
        )}
        <ul
          className={cn(
            'flex items-stretch gap-1 md:flex-col md:gap-1',
            travailReplie && 'md:hidden',
            ouvert && travailDeplie && 'md:mt-1 md:pl-2',
          )}
        >
          {TRAVAIL.map((entree) => (
            <li key={entree.href} className="min-w-0 flex-1 md:flex-none">
              <Link
                href={entree.href}
                aria-current={estActif(pathname, entree.href) ? 'page' : undefined}
                data-testid="onglet-mobile"
                className={classesDuLien(estActif(pathname, entree.href), true)}
              >
                <entree.icone className="shrink-0" />
                {entree.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <nav
        aria-label="Réglages"
        className={cn(
          'relative min-w-0 flex-[1] md:flex md:flex-none md:flex-col',
          // En mode travail, « Réglages » se pose en bas du rail ; en mode
          // réglages, il monte sous « Mon travail » et prend la place.
          ouvert ? 'md:border-t md:border-rule md:pt-2' : 'md:mt-auto',
        )}
      >
        <button
          type="button"
          aria-expanded={ouvert}
          onClick={() => setOuvert((etat) => !etat)}
          data-testid="onglet-mobile"
          // Le même habillage que les quatre onglets du travail, et non une
          // copie de ses classes : deux écritures divergeaient dès la première
          // correction de largeur.
          className={cn(classesDuLien(false, true), ouvert && 'md:font-semibold md:text-ink')}
        >
          <IconeReglages className="shrink-0" />
          Réglages
        </button>

        {/* Le panneau : sur téléphone, un tiroir posé au-dessus de la barre
            basse ; sur le rail, la suite du rail. Il est retiré par l'attribut
            `hidden` — que l'environnement de test honore — dès qu'il n'a rien
            à montrer : tiroir fermé sur téléphone. Sur le rail, il reste là
            pour porter la déconnexion et l'offre de source, et seuls les
            groupes se replient. */}
        <div
          hidden={!ouvert && !large}
          className={cn(
            'absolute right-0 bottom-full mb-1 max-h-[70dvh] w-64 overflow-y-auto rounded-md border border-rule bg-surface p-2 shadow-card',
            'md:static md:mb-0 md:max-h-none md:w-auto md:overflow-visible md:border-0 md:bg-transparent md:p-0 md:shadow-none',
          )}
        >
          <div hidden={!ouvert} className="flex flex-col gap-0.5 md:mt-1">
            {GROUPES_REGLAGES.map((groupe) => {
              const deplie = deplies.has(groupe.id)
              return (
                <div key={groupe.id}>
                  <button
                    type="button"
                    aria-expanded={deplie}
                    onClick={() => basculeGroupe(groupe.id)}
                    className="touch-target flex w-full items-center gap-2 rounded-md px-2 text-sm font-medium text-ink hover:bg-off"
                  >
                    <IconeChevron
                      className={cn('shrink-0 text-muted transition-transform', deplie && 'rotate-90')}
                    />
                    {groupe.label}
                  </button>
                  <ul hidden={!deplie} className="flex flex-col gap-0.5 pl-4">
                    {groupe.entrees.map((entree) => (
                      <li key={entree.href}>
                        <Link
                          href={entree.href}
                          aria-current={estActif(pathname, entree.href) ? 'page' : undefined}
                          className={classesDuLien(estActif(pathname, entree.href))}
                        >
                          {entree.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>

          <form action={onSignOut} className="mt-2 border-t border-rule pt-2">
            <Button variant="quiet" type="submit" className="w-full justify-start">
              Se déconnecter
            </Button>
          </form>

          {/*
            **Article 13 de l'AGPL**, et non un lien de courtoisie. La licence
            oblige quiconque met une version modifiée à disposition *par un
            réseau* à offrir sa source aux utilisateurs qui l'atteignent. Il est
            donc dans la navigation, présent sur chaque écran de l'application,
            et non dans une page « à propos » qu'il faudrait trouver.

            `rel="noreferrer"` : une cible externe ne recevra pas l'adresse de
            l'installation d'où l'on vient — celle-ci est souvent privée.
          */}
          <p className="mt-2 border-t border-rule pt-2 text-xs text-muted">
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noreferrer"
              className="text-link underline"
            >
              Code source
            </a>{' '}
            · {LICENCE}
            {/* La version dit ce qui tourne. Rien du tout quand elle n'a pas
                été figée — une version fausse serait pire. */}
            {version() !== '' && <> · v{version()}</>}
          </p>
        </div>
      </nav>
    </div>
  )
}
