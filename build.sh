# build.sh <group>  On a Mac of GitHub: builds the branch source-<group> in /Users/runner/work/localkit/new and serves it on port 8319.
group="${1:?group}"
export PATH=/opt/homebrew/opt/ffmpeg-full/bin:/opt/homebrew/bin:$PATH
cd /Users/runner/work/localkit || exit 1
[ -d new ] || cp -cR localkit new
cd new || exit 1
ok=; for i in 1 2 3 4 5; do git fetch -q --depth 1 origin "source-$group" && ok=1 && break; sleep 5; done
[ -n "$ok" ] || { echo "The branch source-$group could not be fetched"; exit 1; }
git checkout -q -f FETCH_HEAD && git log --oneline -1
npm ci --no-audit --no-fund > /tmp/ci.log 2>&1 || tail -5 /tmp/ci.log
mv dist/busytex /tmp/busytex-new 2>/dev/null
npx vite build --emptyOutDir > /tmp/build.log 2>&1 || { tail -20 /tmp/build.log; exit 1; }
mv /tmp/busytex-new dist/busytex; node scripts/offline.mjs > /tmp/offline.log 2>&1 || tail /tmp/offline.log
[ -f /tmp/server-new.pid ] && kill "$(cat /tmp/server-new.pid)" 2>/dev/null; sleep 1
(HOST=0.0.0.0 PORT=8319 nohup node server.mjs > /tmp/server-new.log 2>&1 & echo $! > /tmp/server-new.pid); sleep 2
curl -s http://127.0.0.1:8319/healthz | cut -c1-90; echo
