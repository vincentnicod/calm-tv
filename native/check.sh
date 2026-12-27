#!/bin/sh
# Desktop code and synthetic comparisons only. No webOS calls. For the work on the code: it can end well without a candidate and with a gap it
# names. That is no acceptance (node accept.mjs).   sh check.sh --code leaves out the candidates; candidate.sh tries its own.
set -eu
cd "$(dirname "$0")"
. ./env.sh
python3 audit.py --manager # first: it takes seconds, and without it no candidate can be built
node tests/removal.mjs
node tests/stuck.mjs
node tests/contrast.mjs
node tests/coverage.mjs
node tests/builder.mjs
node tests/accept.mjs
node tests/starts.mjs
node tests/timing.mjs
node tests/program.mjs
python3 tests/audit.py --manager
cargo fmt --check
cargo clippy --all-targets --locked --offline -- -D warnings
cargo test --locked --offline
node tests/live.mjs
node tests/pages.mjs
# an earlier Home beside this one. Its commit is not part of the public history
if git cat-file -e 99b7fc55 2>/dev/null; then node tests/pairs.mjs; else echo "NOT RUN: the earlier Home 99b7fc55 is not here"; fi
node tools/matrix.mjs
python3 audit.py
if [ "${1:-}" = --code ]; then
  echo "the code passed, without a candidate"
  exit 0
fi
# every candidate that is kept is still whole
for kept in target/candidate target/candidate-* target/candidates/verified; do
  if [ -f "$kept/SHA256SUMS" ]; then python3 verify.py "$kept"; fi
done
# the rehearsals of the trial need the packages of a candidate (candidate.sh); they run with the present trial/trial.sh
candidate=target/candidates/verified
[ -f $candidate/SHA256SUMS ] || candidate=target/candidate
if [ -f $candidate/SHA256SUMS ]; then
  python3 tests/audit.py $candidate || [ $? = 3 ] # 3: a candidate from before a change of packages.json
  node tests/fixture.mjs $candidate
  node tests/trial.mjs --working $candidate
  node tests/recovery.mjs $candidate
else
  echo "NOT RUN: the rehearsals of the trial, no candidate here (sh candidate.sh)"
fi
