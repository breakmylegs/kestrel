ALTER TABLE "app_user" ALTER COLUMN "theme" SET DEFAULT 'fightmilk';
--> statement-breakpoint
-- 26 Dec 2026: Fight Milk becomes the theme for everyone (Peter). Users can choose another afterwards.
UPDATE "app_user" SET "theme" = 'fightmilk';
