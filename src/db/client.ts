import { PrismaClient } from '@prisma/client'
import { poserDurabiliteSqlite, urlSqliteDurable } from './durabilite'

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

const url = urlSqliteDurable(process.env.DATABASE_URL ?? '')

/**
 * Délais des transactions interactives. Les 5 s par défaut de Prisma ne
 * tiennent pas sur un NAS : le 19/12/2026, l'envoi d'un CRA a expiré à
 * 5,6 s et la page a planté. 30 s laissent une marge large sans masquer un
 * vrai blocage.
 */
export const OPTIONS_TRANSACTION = { maxWait: 10_000, timeout: 30_000 } as const

export const prisma =
  globalForPrisma.prisma ??
  (url === ''
    ? new PrismaClient({ transactionOptions: OPTIONS_TRANSACTION })
    : new PrismaClient({ datasources: { db: { url } }, transactionOptions: OPTIONS_TRANSACTION }))

// Un seul client par processus, en production comme ailleurs. `synchronous` est
// une propriété de connexion : deux clients, c'est deux pools, et un pragma posé
// sur l'un ne dit rien de l'autre. Le rendre global est ce qui fait de « la
// connexion du serveur » une chose qui existe vraiment.
globalForPrisma.prisma = prisma

/**
 * Pose la durabilité SQLite sur la connexion de ce processus.
 * `src/instrumentation.ts` l'appelle au démarrage du serveur, avant que la
 * moindre requête ne soit servie.
 *
 * **Appelée, jamais déclenchée à l'import.** Poser le pragma au chargement du
 * module ouvrirait une connexion pendant `next build`, qui évalue ce fichier :
 * la base de développement du dépôt s'en retrouvait passée en WAL, avec ses
 * fichiers compagnons, par un simple empaquetage. Une construction n'a rien à
 * écrire dans la base de qui la lance.
 */
export function assurerDurabilite(): Promise<void> {
  return poserDurabiliteSqlite(prisma, url)
}
