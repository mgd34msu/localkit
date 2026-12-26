#!/bin/bash
# shell.sh <name> <url of the repository>  Waits for scripts on the branch <name>-scripts and puts what they print on the branch
# <name>-answers. A name server or a connection that fails for a moment does not end it. A file "end" in the scripts does.
name="${1:?name}"; url="${2:?url}"; last=
again() { for wait in 2 5 10 20 40 60; do "$@" && return 0; sleep $wait; done; "$@"; }
git config --global user.name "$(git log -1 --format=%an)"; git config --global user.email "$(git log -1 --format=%ae)"
mkdir -p /tmp/answers; git -C /tmp/answers init -q -b "$name-answers" . ; git -C /tmp/answers remote add origin "$url"
fetch() { rm -rf /tmp/scripts; git clone -q --depth 1 --branch "$name-scripts" "$url" /tmp/scripts; }
send() { git -C /tmp/answers add -A; git -C /tmp/answers commit -q -m "Answer"; again git -C /tmp/answers push -q -f origin "$name-answers"; }
while [ $SECONDS -lt 20400 ]; do
  now=$(git ls-remote "$url" "refs/heads/$name-scripts" 2>/dev/null | cut -f1)
  if [ -n "$now" ] && [ "$now" != "$last" ]; then
    again fetch || continue
    last=$now
    [ -f /tmp/scripts/end ] && exit 0
    rm -rf /tmp/answers/out; mkdir -p /tmp/answers/out
    echo "$now" > /tmp/answers/out/for
    (OUT=/tmp/answers/out perl -e 'alarm shift; exec @ARGV' 1500 bash /tmp/scripts/run.sh) > /tmp/answers/out/text 2>&1 || echo "exit code $?" >> /tmp/answers/out/text
    send || echo "The answer could not be sent."
  fi
  sleep 3
done
exit 0
