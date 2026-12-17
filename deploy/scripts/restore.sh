#!/usr/bin/env bash
# Restaura um backup, SUBSTITUINDO todos os dados atuais de metadados.
# Uso: deploy/scripts/restore.sh arquivo.dump
# O deploy/.env precisa ter o MESMO GZ_SECRET_KEY de quando o backup foi feito.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE="${GZ_ENV_FILE:-.env}"   # outro arquivo de env: GZ_ENV_FILE=/caminho/arquivo.env
FILE="${1:?uso: restore.sh arquivo.dump}"
[ -f "$FILE" ] || { echo "Arquivo não encontrado: $FILE" >&2; exit 1; }
if [ "${GZ_CONFIRM:-}" != "sim" ]; then
  read -r -p "Isto APAGA os dados atuais e restaura $FILE. Digite 'sim' para continuar: " ans
  [ "$ans" = "sim" ] || { echo "Cancelado."; exit 1; }
fi
dc() { docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" "$@"; }
dc stop app
dc exec -T db psql -U gabarize -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS gabarize WITH (FORCE)" -c "CREATE DATABASE gabarize OWNER gabarize"
dc exec -T db pg_restore -U gabarize -d gabarize --no-owner --exit-on-error < "$FILE"
dc start app
echo "Restaurado. Aguarde o healthcheck: docker compose -f deploy/docker-compose.prod.yml ps"
