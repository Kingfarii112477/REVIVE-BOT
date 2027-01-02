# Database changelog

Rules: only new tables and columns. Nothing is renamed or deleted. Each file runs once, in a transaction, and is written down in `schema_migrations`. The live database is changed only by a deployment the owner has agreed to, after a backup.

| File | What | On the live database |
|---|---|---|
| 001 to 016, 018 | earlier work | yes |
| 017_product_spin.sql | 360° viewer | no (declined by the owner) |
| 019_shop_upgrade.sql | 17 tables for statistics, login, club, reviews, battles, messages to other tools; a log of price changes; repairs five sizes that were torn apart | no |
