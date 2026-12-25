#!/usr/bin/env bash
# audit-public-repo.sh: local secret and sensitive-data audit for the public Kestrel repository.
# Scans tracked files AND the full Git history. Uploads nothing. Never prints a full secret value.
# Uses gitleaks when available (pinned version below); always also runs the built-in pattern scan.
# Exit 0 = clean, 1 = likely secret or sensitive file found, 2 = usage/tool error.
# Anything reported must be ROTATED before publication, then removed (history rewrite only after a backup).
set -uo pipefail
GITLEAKS_VERSION="8.30.0"   # pinned; checked with `gitleaks version` when present
cd "$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "not a git repository"; exit 2; }

findings=0
report() { findings=$((findings + 1)); printf '  %-14s %s\n' "$1" "$2"; }
mask() { local v="$1"; [ ${#v} -le 8 ] && echo "****" || echo "${v:0:4}…${v: -2} (${#v} chars)"; }

echo "Kestrel public repository audit ($(date -u +%FT%TZ))"
echo "Commits in history: $(git rev-list --all --count)"

# 1. Forbidden file names anywhere in history.
echo "[1/4] Sensitive file names in history"
git log --all --pretty=format: --name-only --diff-filter=A | sort -u | grep -v '^$' | while read -r f; do
  case "$f" in
    *.env.example|*.example|*/fixtures/*) continue ;;
    .env|*/.env|.env.*|*.pem|*.key|*.p12|*.pfx|*id_rsa*|*id_ed25519*|*.age|*.kdbx|*.sql.gz|*.dump|*.bak|*backup*.tar*|*.sqlite|*.db|secrets/*|*/secrets/*|*credentials*.json|*.tfstate)
      echo "FILE|$f" ;;
  esac
done > /tmp/kestrel-audit-files.$$
while IFS='|' read -r _ f; do report "file" "$f"; done < /tmp/kestrel-audit-files.$$
rm -f /tmp/kestrel-audit-files.$$

# 2. Pattern scan over every blob reachable from any ref (full history), values masked.
echo "[2/4] Secret patterns in all history"
PATTERNS='(sk-(proj-)?[A-Za-z0-9_-]{20,})|(sk-ant-[A-Za-z0-9_-]{20,})|(github_pat_[A-Za-z0-9_]{30,})|(gh[pousr]_[A-Za-z0-9]{30,})|(AKIA[0-9A-Z]{16})|(AIza[0-9A-Za-z_-]{35})|(ya29\.[0-9A-Za-z_-]{20,})|(1//0[0-9A-Za-z_-]{30,})|(GOCSPX-[0-9A-Za-z_-]{20,})|(xox[baprs]-[0-9A-Za-z-]{20,})|(-----BEGIN [A-Z ]*PRIVATE KEY-----)|(postgres(ql)?://[^:/ ]+:[^@/ ]{6,}@)|((password|passwd|secret|api_?key|token)["'"'"' ]*[:=]["'"'"' ]*[A-Za-z0-9/+_=-]{16,})'
ALLOW='(example\.test|example\.com|changeme|placeholder|not-a-real|kestrel-test-only|rt-secret-value|rt-test-token|wrong-secret-value|x{8,}|\$\{|<[A-Z_]+>)'
git rev-list --all | while read -r c; do
  git grep -I -n -E "$PATTERNS" "$c" -- . ':!package-lock.json' ':!**/migrations/meta/*' 2>/dev/null
done | sort -u -t: -k2,3 | grep -viE "$ALLOW" > /tmp/kestrel-audit-hits.$$
while IFS= read -r line; do
  file=$(echo "$line" | cut -d: -f2); ln=$(echo "$line" | cut -d: -f3)
  val=$(echo "$line" | grep -oE "$PATTERNS" | head -1)
  report "secret" "$file:$ln $(mask "$val")"
done < /tmp/kestrel-audit-hits.$$
rm -f /tmp/kestrel-audit-hits.$$

# 3. Home-lab and personal details that must not be public (private addresses, tailnet addresses, emails).
echo "[3/4] Private addresses and personal data in the current tree"
git grep -I -n -E '\b192\.168\.[0-9]+\.[0-9]+\b|\b10\.[0-9]+\.[0-9]+\.[0-9]+\b|\b100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]+\.[0-9]+\b' -- . ':!package-lock.json' ':!**/*.test.ts' ':!scripts/audit-public-repo.sh' 2>/dev/null \
  | grep -vE '100\.64\.0\.10|10\.0\.0\.0|0\.0\.0\.0' | while IFS= read -r l; do report "private-ip" "$(echo "$l" | cut -d: -f1-2)"; done
git grep -I -n -iE '[A-Za-z0-9._%+-]+@(accenture|gmail|outlook|hotmail|icloud)\.[a-z.]+' -- . ':!package-lock.json' ':!**/*.test.ts' ':!scripts/audit-public-repo.sh' 2>/dev/null \
  | while IFS= read -r l; do report "email" "$(echo "$l" | cut -d: -f1-2)"; done

# 4. gitleaks (established scanner) over full history when installed.
echo "[4/4] gitleaks"
if command -v gitleaks >/dev/null 2>&1; then
  v=$(gitleaks version 2>/dev/null | tr -d 'v')
  [ "$v" = "$GITLEAKS_VERSION" ] || echo "  note: gitleaks $v installed, audit pinned to $GITLEAKS_VERSION"
  if ! gitleaks git --redact --no-banner --log-level error . >/tmp/kestrel-gitleaks.$$ 2>&1; then
    report "gitleaks" "$(grep -c 'Finding' /tmp/kestrel-gitleaks.$$) finding(s); run: gitleaks git --redact -v ."
  fi
  rm -f /tmp/kestrel-gitleaks.$$
else
  echo "  gitleaks not installed locally; the built-in scan ran. The home-lab deployer runs gitleaks $GITLEAKS_VERSION in a pinned container."
fi

echo
if [ "$findings" -gt 0 ]; then
  echo "RESULT: $findings finding(s). Rotate any real credential first, then remove it. Do not publish until clean."
  exit 1
fi
echo "RESULT: clean (tracked files and full history)."
