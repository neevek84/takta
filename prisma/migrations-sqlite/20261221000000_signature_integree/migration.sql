-- Signature intégrée : la preuve de ce que le client a fait sur la page /v/…
-- (JSON, vide pour tout autre outil).

-- AlterTable
ALTER TABLE "SignatureRequest" ADD COLUMN "preuve" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "SignatureEnvoiClos" ADD COLUMN "preuve" TEXT NOT NULL DEFAULT '';
