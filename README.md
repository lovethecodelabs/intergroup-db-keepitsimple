# Meeting Database — HACOAA

A login-protected meeting list editor for the Harbor Area Central Office (HACOAA). Editors keep up
meetings, groups, locations and private group contacts. The public sends new meetings and changes
through a form, and those land in a review queue. Every change rewrites the public
[Meeting Guide](https://github.com/code4recovery/spec) JSON feed as a plain file on disk, so nginx can
keep serving it to hacoaa.org, TSML UI and the Meeting Guide app even while the app is stopped.

This is a simplified, self-hosted version of Code for Recovery's
[intergroup-db](https://github.com/code4recovery/intergroup-db):

| intergroup-db | this version |
| --- | --- |
| Fly.io machine + volume | Any Linux server: systemd + nginx (`deploy/`) |
| Tigris (S3) bucket for the feed | A file on disk (`FEED_PATH`), served by nginx |
| Litestream to S3 | `npm run backup` from cron (SQLite `VACUUM INTO`, keeps the newest 30) |
| Drizzle ORM + better-sqlite3 | Plain SQL on Node's built-in `node:sqlite`: no ORM, no native module to compile |
| Google Sheet import | Imports from Meeting Guide / TSML feeds: hacoaa.org, District 04, any other |
| Airtable Area sync (districts 04, 40, 17) | District 04 group records from a CSV, a JSON URL or Airtable |
| Resend email | SMTP (e.g. the server's Postfix) or Resend |
| Google Fonts at build | Geist self-hosted from npm |

Built with Next.js and SQLite. Needs **Node 22.13 or later** (Node 24 recommended).

## Local development

```bash
npm install
cp .env.example .env.local                                   # optional
npm run import -- hacoaa --file tests/fixtures/tsml-sample.json   # sample data (or fetch the real feed: npm run import -- hacoaa)
npm run user:add -- you@example.org "Your Name" admin
npm run dev
```

Open http://localhost:3000 and sign in with your email. If no email is set up, the sign-in link is
printed in the terminal running `npm run dev`.

## Importing meetings

Both hacoaa.org and District 04 run 12 Step Meeting List (or anything else that serves a Meeting Guide
feed), so one importer handles both. You can run it from the **Imports** page (admins only: preview,
then import, from the saved address, one you type in, or an uploaded `.json` file) or from the shell:

```bash
npm run import -- hacoaa --dry-run           # what would change; writes nothing
npm run import -- hacoaa                     # https://hacoaa.org/wp-admin/admin-ajax.php?action=meetings
npm run import -- d04                        # needs D04_FEED_URL (or --url https://…)
npm run import -- hacoaa --file meetings.json
npm run import -- hacoaa --archive-missing   # also archive hacoaa meetings no longer in its feed
```

Importing again is safe:

- **Matched by source and slug.** Each meeting stores where it came from (`source`) and its slug
  there (`source_id`). Importing again updates the meeting instead of adding a copy. Slugs are kept
  where they're free, so links and TSML's "Request a change" still match.
- **Editors win.** If anyone changed a meeting here since its last import (an editor, or an approved
  public request), the import leaves it alone and lists it in the report under "Left alone".
- **Locations are the editors'.** An import adds new addresses, but never changes a saved location.
  The only thing it fills in is a missing pin.
- **No doubles across sources.** If District 04 lists a meeting hacoaa already has (same day, time,
  address and name), it isn't added again.
- **Clean-up:** a meeting listed on several days becomes one meeting per day. Unknown type codes are
  dropped and reported. TSML's `ONL`/`HY` markers are dropped because attendance is worked out from the
  address and link. Meetings with no language get English. "Temporarily closed" (`inactive`) becomes the `TC` type.
- TSML's `group_id` is a WordPress post ID, not a GSO number. It's stored as the group's source ID, and
  the service number is left for an editor to set (or the District 04 list to suggest).

Once this app is where meetings are edited, stop the scheduled hacoaa.org import (see
`deploy/crontab`). Then point hacoaa.org's meeting finder at this app's feed instead.

## District 04 group records

The group form's **GSO / Area service number** field suggests groups from District 04's list. Each
linked group then shows its district record. Load the list in any of these ways:

- **Imports page:** upload the district's group list as a CSV.
- **Shell:** `npm run sync:district -- d04-groups.csv`
- **Automatically, daily:** set `DISTRICT_CSV` (a file path), `DISTRICT_JSON_URL`, or Airtable keys.

CSV and JSON columns are matched loosely: `Group ID` / `Service Number` / `GSO #`, `Group Name` /
`Name`, `City`, `District`, `Status`. Rows marked Inactive are skipped. Rows whose District isn't in
`AREA_DISTRICTS` (default `04`) are skipped too, unless the file has no District column at all.

## Service numbers for hacoaa.org groups (WordPress ID → GSO number)

TSML's `group_id` is the group's WordPress post ID, so imported groups arrive without a GSO service
number. Each keeps its WordPress ID as `hacoaa:<id>` (the Intergroup ID field). To fill in the numbers:

```bash
sudo -u lslwork npm run groups:export -- /var/lib/aa-intergroup/hacoaa-group-map.csv
# fill in / check the Group ID column (in a spreadsheet, keep it as text so leading zeros stay)
sudo -u lslwork npm run groups:map -- /var/lib/aa-intergroup/hacoaa-group-map.csv --dry-run
sudo -u lslwork npm run groups:map -- /var/lib/aa-intergroup/hacoaa-group-map.csv
```

- **The export** lists every hacoaa group: `WordPress ID`, `Group Name`, `Group ID` (the service
  number), `Match` and `Meetings`. A `Group ID` is filled in when the group already has one, or
  suggested when exactly one District 04 record has the same name. Suggestions are name matches only,
  so check them.
- **The map** reads any CSV with a WordPress ID column (`WordPress ID`, `WP ID`, `Post ID`, `group_id` …)
  and a service number column (`Group ID`, `Service Number`, `GSO #` …). A D04 export with a
  WordPress ID column works as it is. Numbers are padded to nine digits. A number another group
  already has is refused. A blank cell leaves the group as it is, unless you pass `--clear-blank`.
  Each group with a number in the District list is linked to its record. Every change is logged in
  History.
- **Meeting IDs work too.** hacoaa.org's feed puts few meetings in a group, so a mapping file often
  lists WordPress **meeting** IDs (TSML's `id`). For those, `groups:map` reads the feed (from
  `HACOAA_FEED_URL`, or `--feed meetings.json`) to find each meeting. It then gives the number to the
  meeting's group. If another group already has that number, the meeting joins that group, so several
  meetings with one number share a group. If the meeting has no group, a new one is made, named after
  its District record (or after the meeting when the number isn't in the District list). A meeting
  already in a group with a different number is left alone and listed.
- Re-importing hacoaa.org keeps these groups, even though its feed lists those meetings without one.
- It's safe to run again. Rows that are already right are counted and skipped.

## Group ID (GSO service number) on the public meeting list

Each group's service number is published in the feed as `group_id` (nine digits, e.g. `"000555001"`).
When the group is linked to a District record, that record's district is published too
(`"district": "District 04"`). TSML UI shows both in the group section of each meeting page:
**Group ID: 000555001**, then **District 04**. Meetings whose group has no number show neither.

- **On this app's demo page** (`/intergroup/demo`), set `GROUP_ID_LINK_PATTERN` in `.env.local` to make
  the Group ID a link (`%group_id%` is replaced), then rebuild.
- **On any public site** (hacoaa.org, a WordPress page …), embed TSML UI pointed at this feed:

```html
<div id="tsml-ui" data-src="https://ls-l.work/intergroup/feed/meetings.json" data-timezone="America/Los_Angeles"></div>
<script>
  var tsml_react_config = {
    // optional: make "Group ID" a link
    // group_id_link_pattern: "https://example.org/group-lookup?group_id=%group_id%",
  };
</script>
<script src="https://tsml-ui.code4recovery.org/app.js" async></script>
```

nginx sends the feed with `Access-Control-Allow-Origin: *`, so any site can load it. The Meeting
Guide app reads the same feed.

## Checks and tests

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

Tests (`tests/`, Vitest) run against a throwaway database and never touch `data/` or any outside
service. They cover the feed importer, the District CSV reader, meeting forms, history, requests,
geocoding with a stand-in, users and the published feed. GitHub Actions runs all four checks on
every pull request and on every push to `main`.

## Pages

- `/`: sign in by email link; signed-in users go to `/meetings`
- `/meetings`: search and filter by day, region or type; add, edit, archive and restore
- `/groups`: each group's meetings, private intergroup contacts and District 04 record
- `/locations`: saved locations (unique by formatted address) with map pins (OpenStreetMap). Staff can
  drag a pin up to 100 m from where the address puts it
- `/requests`: review queue for public submissions: approve, edit then approve, or decline
- `/history`: who changed what, and when
- `/imports`: admins import meetings from feeds and District 04 records from a CSV
- `/users`: admins add people and set each one's role (admin or editor)
- `/submit`: the public New / Updated Meeting Form. `/submit?slug=<slug>` fills in a meeting; each
  meeting's `feedback_url` in the feed links there
- `/meetings.json`: live preview of the feed
- `/demo`: public; the live feed in [TSML UI](https://tsml-ui.code4recovery.org)

## Deploying at https://ls-l.work/intergroup (AlmaLinux 9)

One Node process (port 3100) behind the existing `ls-l.work` nginx site, served under `/intergroup`,
running as `lslwork`.

- **Code:** `/home/lslwork/public_html/intergroup`. It's inside the web root, but nginx sends all of
  `/intergroup` to the app and serves nothing from that folder.
- **Data:** `/var/lib/aa-intergroup` (database, feed, backups). It's outside the web root on
  purpose, so the database and backups can never be downloaded.
- **Settings:** `.env.local` in the code folder. Next.js, the npm scripts and the systemd service all
  read it. nginx returns 404 for any `/intergroup/.…` path, so it can't be downloaded. Keep it
  `chmod 600` and owned by `lslwork`.

**First time** (as root):

```bash
# Node 22.13+ (AppStream module, or NodeSource for Node 24)
dnf module reset -y nodejs && dnf module install -y nodejs:22
node -v

APP=/home/lslwork/public_html/intergroup
mkdir -p /var/lib/aa-intergroup/feed /var/lib/aa-intergroup/backups
chown -R lslwork:lslwork /var/lib/aa-intergroup
# put the code in $APP (git clone, or unzip aa-intergroup.zip and move its contents there)
chown -R lslwork:lslwork "$APP"

cp "$APP/deploy/env.local.ls-l.work" "$APP/.env.local"     # ready-made for ls-l.work
chown lslwork:lslwork "$APP/.env.local" && chmod 600 "$APP/.env.local"
# Edit it: at least
#   APP_URL=https://ls-l.work/intergroup
#   BASE_PATH=/intergroup
#   PORT=3100
#   DATABASE_PATH=/var/lib/aa-intergroup/app.db
#   FEED_PATH=/var/lib/aa-intergroup/feed/meetings.json
#   BACKUP_DIR=/var/lib/aa-intergroup/backups
#   SMTP_URL=… (or RESEND_API_KEY=…), EMAIL_FROM=…, OFFICE_EMAIL=…

cd "$APP"
sudo -u lslwork npm ci
sudo -u lslwork npm run build                      # reads BASE_PATH from .env.local
grep -o '"basePath":"[^"]*"' .next/routes-manifest.json   # must print "/intergroup"
sudo -u lslwork npm run import -- hacoaa --dry-run
sudo -u lslwork npm run import -- hacoaa
sudo -u lslwork npm run user:add -- you@example.org "Your Name" admin
sudo -u lslwork npm run login-link -- you@example.org    # prints a sign-in link (no email needed)

cp deploy/aa-intergroup.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now aa-intergroup
curl -sI http://127.0.0.1:3100/intergroup | head -1    # expect 200

# nginx: two snippets, included in the existing ls-l.work HTTPS server block
cp deploy/nginx-intergroup.conf       /etc/nginx/snippets/intergroup.conf
cp deploy/nginx-intergroup-proxy.conf /etc/nginx/snippets/intergroup-proxy.conf
#   …then inside  server { server_name ls-l.work; listen 443 ssl; … }  add:
#       include /etc/nginx/snippets/intergroup.conf;
# SELinux: let nginx proxy to Node and read the feed file
setsebool -P httpd_can_network_connect 1
semanage fcontext -a -t httpd_sys_content_t "/var/lib/aa-intergroup/feed(/.*)?"
restorecon -Rv /var/lib/aa-intergroup/feed
nginx -t && systemctl reload nginx
curl -sI https://ls-l.work/intergroup/.env | head -1   # expect 404

# nightly backup: add the lines in deploy/crontab to lslwork's crontab (crontab -u lslwork -e)
```

**Run every command as `lslwork`** (`sudo -u lslwork …`), never as root. A command run as root
creates database files the service can't write to. That shows up as a 500 error and
`attempt to write a readonly database` in `journalctl -u aa-intergroup`. To fix it:
`chown -R lslwork:lslwork /var/lib/aa-intergroup`.

Then:

- App: `https://ls-l.work/intergroup` (sign-in), `/intergroup/meetings`, `/intergroup/imports`, …
- Public form: `https://ls-l.work/intergroup/submit`
- Public feed (from disk, always up): `https://ls-l.work/intergroup/feed/meetings.json`

Sub-path notes:

- **`BASE_PATH` must be set both when you build and when the app starts.** `next start` reads the
  config again at startup. Both read `.env.local`, so this is covered once it's there. A build or start without it
  gives 404s under `/intergroup`.
- **`APP_URL` includes `/intergroup`.** Sign-in emails and each meeting's `feedback_url` are built from it.
- **The session cookie is scoped to `/intergroup`.** It isn't sent to anything else on ls-l.work.
- **nginx has to pass the browser's host exactly** (`$http_host` in the proxy snippet). Next.js turns
  down form submissions when `X-Forwarded-Host` and `Origin` differ, so a mismatch breaks every save.
- **`proxy_pass` has no path or trailing slash**, so `/intergroup/…` reaches the app unchanged.

**After that:** `sudo /home/lslwork/public_html/intergroup/deploy/update.sh` pulls, tests, builds, backs up and restarts.

**Backups:** `npm run backup` takes a consistent copy while the app runs. Copy `BACKUP_DIR` somewhere
else too (rsync, restic or rclone): a backup on the same disk won't survive the disk failing. To
restore, stop the service, copy a backup over `DATABASE_PATH`, delete any `app.db-wal` and
`app.db-shm` next to it, and start the service.

**Schema changes:** `db/schema.sql` creates the tables on first start. Later changes go at the end of
`MIGRATIONS` in `lib/db/migrations.ts`, which runs each one once (tracked by `PRAGMA user_version`).

## License

[MIT](LICENSE). Based on intergroup-db © Code for Recovery.
