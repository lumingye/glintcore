#!/usr/bin/env sh
set -eu
: "${GLINT_CORE_DATA_DIR:=$(pwd)/.work/data}"
: "${GLINT_CORE_PORT:=4317}"
export GLINT_CORE_DATA_DIR GLINT_CORE_PORT
exec node server/index.mjs
