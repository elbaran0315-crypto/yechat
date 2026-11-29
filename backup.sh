#!/bin/bash
set -euo pipefail
umask 077   # DB 덤프와 사진 스냅샷은 이 계정만 읽을 수 있게

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKUP_DIR="$PROJECT_DIR/backups"
DATE=$(date +%Y-%m-%d)
KEEP_DAYS=30

mkdir -p "$BACKUP_DIR"

# DB dump
docker compose -f "$PROJECT_DIR/docker-compose.yml" exec -T db \
  pg_dump -U postgres yechat | gzip > "$BACKUP_DIR/db-$DATE.sql.gz"

# 사진 업로드 백업 — backups/uploads/YYYY-MM-DD/ 날짜별 스냅샷.
# 사진은 거의 바뀌지 않으므로 전날 스냅샷을 하드링크로 복제(cp -al)한 뒤 새로 생기거나
# 바뀐 파일만 실제로 복사한다. 30일치를 보관해도 디스크는 사진 1벌 + 변경분만 차지한다.
# 바뀐 파일은 rm 후 새로 써서 하드링크를 끊는다 — 덮어쓰면 이전 스냅샷까지 같이 바뀐다.
SNAP_DIR="$BACKUP_DIR/uploads"
mkdir -p "$SNAP_DIR"
PREV=$(find "$SNAP_DIR" -mindepth 1 -maxdepth 1 -type d -name '????-??-??' ! -name "$DATE" | sort | tail -1)
TMP="$SNAP_DIR/.tmp-$DATE"
rm -rf "$TMP"
if [ -n "$PREV" ]; then
  cp -al "$PREV" "$TMP"
else
  mkdir "$TMP"
fi

for f in "$TMP"/*; do
  [ -e "$f" ] || continue
  if [ ! -e "$PROJECT_DIR/uploads/$(basename "$f")" ]; then
    rm -f "$f"
  fi
done

for f in "$PROJECT_DIR"/uploads/*; do
  [ -f "$f" ] || continue
  t="$TMP/$(basename "$f")"
  if ! cmp -s "$f" "$t"; then
    rm -f "$t"
    cp -p "$f" "$t"
  fi
done

rm -rf "${SNAP_DIR:?}/$DATE"
mv "$TMP" "$SNAP_DIR/$DATE"

# 오래된 백업 정리 (30일 초과)
find "$BACKUP_DIR" -maxdepth 1 -name "*.gz" -mtime "+$KEEP_DAYS" -delete
CUTOFF=$(date -d "-$KEEP_DAYS days" +%Y-%m-%d)
for d in "$SNAP_DIR"/????-??-??; do
  [ -d "$d" ] || continue
  if [[ "$(basename "$d")" < "$CUTOFF" ]]; then
    rm -rf "$d"
  fi
done

echo "$(date '+%Y-%m-%d %H:%M:%S') backup complete: db-$DATE.sql.gz, uploads/$DATE/"
