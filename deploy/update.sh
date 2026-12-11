#!/usr/bin/env bash
# Pulls the latest code, checks and builds it, and restarts the app. Run as root (or with sudo):
#   sudo /home/lslwork/public_html/intergroup/deploy/update.sh
set -euo pipefail
APP=/home/lslwork/public_html/intergroup
USER_NAME=lslwork
cd "$APP"
as() { sudo -u "$USER_NAME" bash -c "$*"; }
if [ -d .git ]; then sudo -u "$USER_NAME" git pull --ff-only; fi
as npm ci --no-audit --no-fund
as npm test
as npm run build                     # reads BASE_PATH=/intergroup from .env.local
as npm run -s backup                 # in case the new version changes the schema
systemctl restart aa-intergroup
systemctl --no-pager --lines=5 status aa-intergroup
