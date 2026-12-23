# Postgres with pgvector and pgBackRest: continuous WAL plus a daily full copy in a separate bucket.
FROM pgvector/pgvector:pg17
RUN apt-get update && apt-get install -y --no-install-recommends pgbackrest ca-certificates && rm -rf /var/lib/apt/lists/* && mkdir -p /etc/pgbackrest /var/spool/pgbackrest && chown -R postgres:postgres /etc/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest /var/log/pgbackrest
COPY backup.sh restore.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh
