#!/usr/bin/env bash
# Backup do Postgres de metadados (usuários, conexões, datasets, relatórios, versões, execuções e arquivos).
# Uso: deploy/scripts/backup.sh [pasta-de-destino]      (padrão: ./backups)
# Não inclui o GZ_SECRET_KEY: guarde o deploy/.env em local seguro, separado do dump.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE="${GZ_ENV_FILE:-.env}"   # outro arquivo de env: GZ_ENV_FILE=/caminho/arquivo.env
DEST="${1:-backups}"
mkdir -p "$DEST"
FILE="$DEST/gabarize-$(date +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$FILE.partial"' EXIT   # não deixa arquivo parcial se algo falhar
docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" exec -T db \
  pg_dump -U gabarize -d gabarize --format=custom --no-owner > "$FILE.partial"
mv "$FILE.partial" "$FILE"
chmod 600 "$FILE"
echo "Backup criado: $FILE ($(du -h "$FILE" | cut -f1))"
