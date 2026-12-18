#!/bin/sh
# Push one build tag, without force. Retry explicit HTTP 5xx transport failures only.
set -eu
remote=$1
ref=$2
case "$ref" in refs/tags/v*) ;; *) echo 'Refusing a non-build tag ref' >&2; exit 2;; esac
git check-ref-format "$ref"
for attempt in 1 2 3; do
  if output=$(git push "$remote" "$ref" 2>&1); then
    printf '%s\n' "$output"
    exit 0
  fi
  printf '%s\n' "$output" >&2
  if [ "$attempt" -eq 3 ] || ! printf '%s\n' "$output" | grep -Eq 'returned error: 5[0-9][0-9]([^0-9]|$)|HTTP/[0-9.]+ 5[0-9][0-9]([^0-9]|$)|HTTP 5[0-9][0-9]([^0-9]|$)'; then
    exit 1
  fi
  echo "Tag push received HTTP 5xx; retrying (attempt $attempt of 3)" >&2
  sleep "$((attempt * 2))"
done
