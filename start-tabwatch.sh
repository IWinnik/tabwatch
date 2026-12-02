#!/bin/sh
# Starts TabWatch on macOS / Linux (the same as `npm start`).
# TABWATCH_AUTORESTORE=1 -> restores tabs without asking. Extra arguments go to Electron.
cd "$(dirname "$0")" || exit 1
exec ./node_modules/.bin/electron . "$@"
