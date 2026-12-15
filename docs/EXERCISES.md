# Training exercises

For a half-day user training and a shorter admin session. Use the **Sample project** (the setup wizard can create it): it runs against a public practice site, so no real system is touched. The username is `tomsmith`; the password is the secret variable `password`.

## Users (3 to 4 hours)

1. **Look around (10 min).** Open the Dashboard. Find the Sample project, its test count and its last run. Press Ctrl+K, type "sign", and open the "Sign in" step group.
2. **Run a test (10 min).** Open "Sign in with a valid account" and press Run. Watch the steps appear. Open the screenshot of the last step.
3. **Break it on purpose (10 min).** Run "A wrong password shows an error". Why does it pass although the sign-in fails? (Because it expects the error message.)
4. **Record your own (30 min).** Create a project for an app your team tests. Add an environment. Record: open the home page, search for something, open a result. Save as "Search finds a product".
5. **Make it readable (20 min).** Rename each step so a colleague who did not record it understands it. Add two checks: one for the address, one for visible text.
6. **Use a variable (15 min).** Replace the search word with `{{searchTerm}}` and define the variable in the environment.
7. **Step groups (20 min).** Move the first steps into a group, use the group in a second test, then change the group once and run both.
8. **Data table (20 min).** Make a table with three search words. Link the test to it and run: three results.
9. **Version history (10 min).** Delete a step and save. Open Version history, compare, restore the earlier version.
10. **Export (20 min).** Export the test, unzip, follow the README, run it on your laptop. Find the secret variable in `.env.example`.
11. **Schedule and notify (20 min).** Schedule the suite for 07:00 on weekdays and add a webhook or email channel for failures.

**Check yourself:** you can explain the difference between a variable and a secret variable; you can make a test pass again after the page changed without re-recording.

## Admins (about 1.5 hours)

1. **People (15 min).** Invite a QA Engineer and a Viewer by link. Sign in as each in a private window. What can the Viewer not do? Try to create a project as the Viewer; read the message.
2. **Branding (5 min).** Set a logo and an accent color. Try a very light gray; read why it is refused.
3. **System health (10 min).** Open Admin > System health. Stop the worker (`docker compose stop worker`), reload, and read the message. Start it again.
4. **Backup and restore (30 min).** Run `./backup.sh`. On a spare machine install the same version and `./restore.sh` the backup. Sign in and open a project.
5. **Upgrade (15 min).** On the spare machine run `./upgrade.sh <next version>`. Then make it fail on purpose (an unknown version) and read what happens.
6. **Rotate the key (15 min).** Create a secret variable, run `./rotate-key.sh`, and check the variable still works. Where do the keys live now?
7. **Import and export (10 min).** Export a bundle, import it, and enter the secret values again.
