# clamd for ARM64 (the official clamav/clamav image publishes amd64 only). Debian's clamav-daemon, non-root,
# listening on TCP 3310 inside the private Docker network only. freshclam refreshes signatures every 6 hours.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends clamav-daemon clamav-freshclam ca-certificates tini \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/clamav /var/lib/clamav && chown clamav:clamav /run/clamav /var/lib/clamav \
 && sed -i 's/^LocalSocket .*/# LocalSocket disabled/; s/^#\?TCPSocket .*//' /etc/clamav/clamd.conf \
 && printf 'TCPSocket 3310\nTCPAddr 0.0.0.0\nForeground true\nStreamMaxLength 25M\nMaxFileSize 25M\nMaxScanSize 60M\nConcurrentDatabaseReload no\n' >> /etc/clamav/clamd.conf \
 && sed -i 's/^Foreground .*/Foreground false/' /etc/clamav/freshclam.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh
USER clamav
EXPOSE 3310
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
HEALTHCHECK --interval=30s --timeout=10s --start-period=300s --retries=5 CMD ["sh", "-c", "printf 'zPING\\0' | timeout 5 bash -c 'cat > /dev/tcp/127.0.0.1/3310' 2>/dev/null; clamdscan --version >/dev/null 2>&1 || exit 1; pgrep clamd >/dev/null"]
