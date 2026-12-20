# Nightly updates on a self-hosted NAS

These notes are for running RetireePlan on a home NAS (written on a Synology with Container
Manager) so that it picks up new versions by itself, instead of rebuilding from source by hand.

## How it fits together

1. **GitHub builds the images.** `.github/workflows/container-release.yml` builds the API and web
   images each time `main` changes and publishes them to this repository's GitHub Container
   Registry as `ghcr.io/<owner>/retiree-plan-api:latest` and `ghcr.io/<owner>/retiree-plan-web:latest`
   (plus `sha-<commit>` tags). Nothing is built when `main` has not changed. Run the workflow by
   hand from the Actions tab to publish right away.
2. **The NAS checks every night.** A scheduled task runs `update-retireeplan` in the Compose project
   folder. When neither image changed, it stops at "up to date". Otherwise it stops the API, copies
   `./data` (the SQLite database) to `./backups/<time>`, starts the new images, and waits up to five
   minutes for `/api/health`. The API applies any new database migration as it starts.
3. **It goes back by itself.** If the new API never reports healthy, the script puts the data copy
   back, starts the previous images again, remembers the rejected pair so later runs skip it until a
   newer build exists, and exits non-zero so the scheduler can email you. Because the database is
   copied while the API is stopped, going back also undoes a migration.

The newest seven backups are kept (`RETIREEPLAN_KEEP_BACKUPS` changes that).

## One-time setup

1. **Turn on Actions for the fork.** On GitHub, open the repository's Actions tab and enable
   workflows (forks start with them off). Then run "Publish Container Images" once by hand so both
   images exist. GitHub-hosted runners are free for public repositories.
2. **Sign the NAS in to the registry**, if it is not already (one sign-in covers every package of
   the same GitHub account): create a classic personal access token with only `read:packages`, then
   run `sudo docker login ghcr.io --username <GitHub user>` and paste the token at the password
   prompt. Docker keeps it in root's Docker configuration; it never goes into the project or `.env`.
3. **Point the Compose project at the images.** In the project's `compose.yaml`, replace the `build:`
   entries of the `api` and `web` services with `image: ghcr.io/<owner>/retiree-plan-api:latest` and
   `image: ghcr.io/<owner>/retiree-plan-web:latest`. Keep the database in `./data`.
4. **Install the script** next to `compose.yaml` and make it executable:
   `sudo curl -fsSL -o update-retireeplan https://raw.githubusercontent.com/<owner>/retiree-plan/main/ops/nas/update-retireeplan && sudo chmod 755 update-retireeplan`.
   Run `sudo ./update-retireeplan` once by hand and check that it ends with "updated" or "up to date".
5. **Schedule it.** DSM Control Panel > Task Scheduler > Create > Scheduled Task > User-defined
   script, user `root`, daily at a quiet hour (for example 03:45), command
   `/volume1/docker/retireeplan/update-retireeplan` (your project folder), with "Send run details by
   email" when the script terminates abnormally.

## Without published images: rebuild from source

When GitHub Actions cannot run for the account (for example a billing block), use
`update-retireeplan-from-source` instead. It needs no registry sign-in and keeps the `build:` entries
in `compose.yaml`. Each run asks GitHub for the newest commit on `main` and stops at "up to date" when
that commit is already built. Otherwise it downloads the commit, builds new images while the current
ones keep running, stops the API, copies `./data` to `./backups/<time>`, starts the new images and
waits for `/api/health`. If the API never reports healthy it puts back the data copy, the previous
`./src` and the previous images, and skips that commit until a newer one exists. A failed build
changes nothing and is tried again on the next run.

Install it next to `compose.yaml`:
`sudo curl -fsSL -o update-retireeplan-from-source https://raw.githubusercontent.com/<owner>/retiree-plan/main/ops/nas/update-retireeplan-from-source && sudo chmod 755 update-retireeplan-from-source`,
run `sudo ./update-retireeplan-from-source` once by hand, and schedule it as in step 5 above with
the command `/volume1/docker/retireeplan/update-retireeplan-from-source`. A build takes about ten
minutes on a Celeron J4125. `RETIREEPLAN_REPO` and `RETIREEPLAN_BRANCH` change where it reads from.

## Going back by hand

Stop the project, replace `./data` with the backup you want from `./backups/`, and start it again.
To pin a version instead of following `latest`, use a `sha-<commit>` tag in `compose.yaml`.
