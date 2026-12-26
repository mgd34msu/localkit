#!/usr/bin/env bash
# Starts Safari in the simulator of an iPhone or iPad on a Mac and makes its tab reachable on port 9222, for ENGINE=iphone.
#   scripts/simulator.sh "iPhone 17"            with the newest iOS
#   scripts/simulator.sh "iPhone 16" 18.6
# It needs Xcode and ios_webkit_debug_proxy, which "brew install ios-webkit-debug-proxy" installs.
set -euo pipefail
mkdir -p /tmp/out
device=$(xcrun simctl list devices available --json | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0)), number = (name) => Number(name.match(/iOS-(\d+)-(\d+)/).slice(1).map((part) => part.padStart(3, "0")).join(""));
  const all = Object.entries(devices).filter(([name]) => /iOS-\d/.test(name) && (!process.argv[2] || name.endsWith("iOS-" + process.argv[2].replace(".", "-")))).sort(([a], [b]) => number(b) - number(a)).flatMap(([, list]) => list);
  console.log(all.find(({ name }) => name === process.argv[1])?.udid ?? "");' "$1" "${2:-}")
[ -n "$device" ] || { echo "Xcode has no simulator called $1${2:+ with iOS $2}."; exit 1; }
xcrun simctl boot "$device" 2> /dev/null || true
xcrun simctl bootstatus "$device" -b > /dev/null
# The simulator has no camera. With these, Safari shows a made-up one, and a microphone that beeps. It still asks before every
# page, so a small program says yes.
for kind in WebKitInternal WebKitDebug WebKitExperimental WebKit ""; do
  xcrun simctl spawn "$device" defaults write com.apple.mobilesafari "${kind}MockCaptureDevicesEnabled" -bool true
done
xcrun simctl terminate "$device" com.apple.mobilesafari 2> /dev/null || true
open -a Simulator
swiftc -o /tmp/out/simulator-allow "$(dirname "$0")/simulator-allow.swift"
nohup /tmp/out/simulator-allow > /tmp/out/allow.log 2>&1 &
# Right after its start a simulator can be too busy to open Safari.
for _ in $(seq 10); do xcrun simctl openurl "$device" http://127.0.0.1:8318/healthz && break; sleep 10; done
for _ in $(seq 60); do
  socket=$(lsof -aUc launchd_sim 2> /dev/null | grep -o '/[^ ]*com.apple.webinspectord_sim.socket' | head -1 || true)
  [ -n "$socket" ] && break
  sleep 1
done
nohup ios_webkit_debug_proxy -s "unix:$socket" -c null:9221,:9222-9322 -F > /tmp/out/proxy.log 2>&1 &
for _ in $(seq 60); do
  curl -s http://127.0.0.1:9222/json | grep -q webSocketDebuggerUrl && exit 0
  sleep 1
done
echo "Safari in the simulator shows no tab."; exit 1
