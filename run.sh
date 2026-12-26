export PATH=/opt/homebrew/opt/ffmpeg-full/bin:/opt/homebrew/bin:$PATH
bash /tmp/scripts/build.sh mac-checks || exit 1
cd /Users/runner/work/localkit/new && git log --oneline -2 | cat
pkill -9 -x safaridriver; pkill -9 -x Safari; sleep 1; (nohup safaridriver -p 4723 > /tmp/driver.log 2>&1 &); sleep 2
export ENGINE=safari LOCALKIT_TEST_ORIGIN=http://127.0.0.1:8319
echo "== the checks"; perl -e 'alarm shift; exec @ARGV' 700 node scripts/verify-checks.mjs --jobs 1 "fine patterns get smaller evenly" "a gray scan keeps every value" "a picture of one row of pixels" "The minimap shows fine lines" 2>&1 | tail -30 | cut -c1-500
cp /tmp/scripts/probe.mjs zz-probe.mjs; echo "== brightness"; perl -e 'alarm shift; exec @ARGV' 200 node zz-probe.mjs 2>&1 | head -24 | cut -c1-200; rm zz-probe.mjs
echo "== tools"; LOCALKIT_TEST_RESULTS=/tmp/last perl -e 'alarm shift; exec @ARGV' 1800 node scripts/verify-tools.mjs --jobs 1 images studios cursor-generator sticker-maker timelapse video-thumbnails gif-frames filmstrip-sheet color-blindness-simulator barcode-scanner images-to-pdf epub-builder > /tmp/last.log 2>&1
grep -iE "fail|wrong|error" /tmp/last.log | head -40 | cut -c1-500; tail -5 /tmp/last.log | cut -c1-400; cp /tmp/last.log "$OUT"/ 2>/dev/null; uptime
