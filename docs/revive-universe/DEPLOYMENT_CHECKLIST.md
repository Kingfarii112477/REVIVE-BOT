# Deployment checklist

Nothing here is done without the owner's yes. Steps and commands: `../DEPLOYMENT.md` and `../shop-upgrade/DEPLOYMENT_GUIDE.md`.

- [ ] All tests pass on the exact copy that goes live
- [ ] The copy does not contain the 360° viewer (declined)
- [ ] `git diff` against the live copy read once more; nothing deleted that is in use
- [ ] Scan for secrets: 0
- [ ] Backup of the database made
- [ ] The owner knows what the new migrations do and has said yes
- [ ] Deployed; the live files are the same as the tested ones
- [ ] Home, a pair, the bag, the dashboard and "Salam" on WhatsApp work
- [ ] No errors in the log for 15 minutes
- [ ] Way back known: deploy the commit before (the new tables do not disturb the old version)
