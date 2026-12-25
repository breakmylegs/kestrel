#!/bin/sh
# First run downloads signatures (needed before clamd can start), then freshclam runs as a daemon and clamd in the foreground.
set -e
if [ ! -s /var/lib/clamav/main.cvd ] && [ ! -s /var/lib/clamav/main.cld ]; then
  freshclam --stdout --foreground || { echo "initial signature download failed"; exit 1; }
fi
freshclam --daemon --checks=4 --stdout
exec clamd --foreground
