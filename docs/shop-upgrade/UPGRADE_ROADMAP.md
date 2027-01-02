# Upgrade roadmap

State on 2 January 2027: milestones 0 to 7 are built and tested on the working branch. Milestone 8 ends with the release, which needs the owner's yes.

| Milestone | Content |
|---|---|
| 0 | Audit, checkpoint tag, these documents |
| 1 | Shopping engine: filters, search, recently viewed, similar pairs, server check of the bag, real event counts |
| 2 | Video feed with size and bag button, feeds (new, popular, for you), story mode |
| 3 | AI stylist, comparison, saved searches, alerts, size assistant, outfits |
| 4 | Photo search on the phone, matchmaker quiz |
| 5 | Sneaker battle, moderated reviews |
| 6 | REVIVE Club: login with WhatsApp, order tracking, points, levels, rewards, referrals |
| 7 | Dashboard: shop statistics, moderation, club, feature switches, automation webhooks |
| 8 | Full test, speed and security check, signed APK and AAB |

Order of release: everything is built and tested on the working branch first. One deploy after the owner says yes.
The database change (`019_shop_upgrade.sql`) only adds tables. The old site keeps working on the same database.
