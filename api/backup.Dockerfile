FROM postgres:17-alpine
RUN apk add --no-cache aws-cli
COPY backup/backup.sh /usr/local/bin/velrona-backup
RUN chmod 0755 /usr/local/bin/velrona-backup
ENTRYPOINT ["/usr/local/bin/velrona-backup"]
