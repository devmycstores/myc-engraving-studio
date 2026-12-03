#!/bin/sh
# Render build: copies web/ to web/dist and inserts your Apps Script web-app URL.
set -e
case "$APPS_SCRIPT_URL" in
  https://script.google.com/macros/s/*/exec) ;;
  *) echo "APPS_SCRIPT_URL must be your web app URL, like https://script.google.com/macros/s/XXXX/exec"; exit 1 ;;
esac
rm -rf web/dist && mkdir -p web/dist
sed "s#__APPS_SCRIPT_URL__#$APPS_SCRIPT_URL#g" web/index.html > web/dist/index.html
cp web/logo.png web/favicon.png web/dist/
mkdir -p web/dist/admin && cp web/dist/index.html web/dist/admin/index.html   # /admin
echo "Built web/dist for $APPS_SCRIPT_URL"
