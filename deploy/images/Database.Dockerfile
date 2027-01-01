FROM postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325
RUN apk add --no-cache pgbackrest=2.60.1-r0 restic=0.20.0-r0 openssl
COPY deploy/images/db/ /ops/
RUN chmod +x /ops/*.sh && cp /ops/init.sh /docker-entrypoint-initdb.d/10-roles.sh
ENTRYPOINT ["/ops/start.sh"]
CMD ["postgres"]
