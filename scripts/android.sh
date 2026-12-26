#!/usr/bin/env bash
# Starts an Android phone in the emulator and makes its Chrome reachable on port 9222, for ENGINE=android.
#   scripts/android.sh "system-images;android-36;google_apis;x86_64"
# Without an argument it starts the same phone again.
# It needs the Android SDK in ANDROID_HOME and a computer that can run its emulator, on Linux with /dev/kvm.
set -euo pipefail
mkdir -p /tmp/out "$HOME/.android/avd"
export ANDROID_AVD_HOME="$HOME/.android/avd"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
if [ -n "${1:-}" ]; then
  (yes || true) | sdkmanager --install "$1" emulator platform-tools > /tmp/out/sdk.log 2>&1 || { tail -20 /tmp/out/sdk.log; exit 1; }
  echo no | avdmanager create avd -n phone -k "$1" -d pixel_7 > /tmp/out/avd.log 2>&1
else
  # The helpers of the emulator go on without it and hold the locks of the phone's files.
  adb kill-server || true
  pkill -9 -f "$ANDROID_HOME/emulator/" || true
  sleep 3
  find "$ANDROID_AVD_HOME" -name '*.lock' -exec rm -rf {} +
fi
# The video decoder of the emulator runs outside of the phone and has ended it. Without it the phone decodes itself.
nohup emulator -avd phone -no-window -no-boot-anim -no-snapshot -gpu swiftshader_indirect -feature -HardwareDecoder -memory 6144 -cores 4 >> /tmp/out/emulator.log 2>&1 &
timeout 400 adb wait-for-device shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 1; done'
adb root > /dev/null; sleep 3; adb wait-for-device
adb shell settings put global window_animation_scale 0
# Chrome reads its options from this file when it is the app that is being tested.
adb shell 'echo "chrome --disable-fre --no-default-browser-check --no-first-run --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
# This way of reaching this computer ends whenever adb starts again, so it comes last.
adb reverse tcp:8318 tcp:8318 > /dev/null
for _ in $(seq 10); do
  adb shell am start -a android.intent.action.VIEW -d http://127.0.0.1:8318/healthz com.android.chrome > /dev/null
  for _ in $(seq 10); do adb shell cat /proc/net/unix | grep -aq '@chrome_devtools_remote' && break 2; sleep 2; done
done
adb forward tcp:9222 localabstract:chrome_devtools_remote > /dev/null
curl --silent --show-error --fail --retry 20 --retry-all-errors --retry-delay 2 http://127.0.0.1:9222/json/version
