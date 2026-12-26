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
  # A computer without pkill would keep the old emulator, and the new one refuses to start next to it.
  command -v pkill > /dev/null || { echo "pkill is missing. Install procps."; exit 1; }
  pkill -9 -f "$ANDROID_HOME/emulator/" || true
  for _ in $(seq 30); do pgrep -f "$ANDROID_HOME/emulator/" > /dev/null || break; sleep 1; done
  find "$ANDROID_AVD_HOME" -name '*.lock' -exec rm -rf {} +
fi
# The emulator would start one, too, in the same moment as this script, and then neither of them reaches the phone.
adb start-server
# The video decoder of the emulator runs outside of the phone and has ended it. Without it the phone decodes itself. With
# "-gpu swiftshader_indirect" the whole phone stopped answering when a page played its first to fourth film. With
# "-gpu swangle_indirect" a canvas lost what was drawn on it before a picture.
nohup emulator -avd phone -no-window -no-boot-anim -no-snapshot -gpu lavapipe -feature -HardwareDecoder -memory 6144 -cores 4 >> /tmp/out/emulator.log 2>&1 &
# Asks again and again until the phone gives an answer, because a single question can hang while the phone starts.
answers() { # answers <what it must say> <seconds> <question to the phone ...>
  local end=$((SECONDS + $2))
  while [ $SECONDS -lt $end ]; do
    [ "$(timeout 10 adb shell "${@:3}" 2> /dev/null | tr -d '\r')" = "$1" ] && return
    sleep 2
  done
  echo "The phone does not answer: ${*:3}"
  tail -20 /tmp/out/emulator.log
  exit 1
}
answers 1 400 getprop sys.boot_completed
timeout 30 adb root > /dev/null || true
answers root 60 whoami
adb shell settings put global window_animation_scale 0
# A check types without the keyboard on the screen, which covers half of the page and shifts the rest under Playwright's mouse.
# Android turns the last keyboard on again by itself, so the app that brings it is switched off. The one
# for speaking also brings the voices for reading aloud, and stays.
adb shell 'for keyboard in $(ime list -a -s); do case "$keyboard" in *.tts/*) ;; *) pm disable-user --user 0 "${keyboard%%/*}" ;; esac; done' > /dev/null
# Chrome reads its options from this file when it is the app that is being tested.
# In the emulator the process of Chrome for graphics ends now and then. After the third time Chrome would change to another
# way of drawing, in which a canvas without transparency loses what is on it, also in a page without LocalKit.
adb shell 'echo "chrome --disable-gpu-process-crash-limit --disable-fre --no-default-browser-check --no-first-run --use-fake-device-for-media-stream --use-fake-ui-for-media-stream" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line'
adb shell am set-debug-app --persistent com.android.chrome
# This way of reaching this computer ends whenever adb starts again, so it comes last.
adb reverse tcp:8318 tcp:8318 > /dev/null
for _ in $(seq 10); do
  adb shell am start -a android.intent.action.VIEW -d http://127.0.0.1:8318/healthz com.android.chrome > /dev/null
  for _ in $(seq 10); do adb shell cat /proc/net/unix | grep -aq '@chrome_devtools_remote' && break 2; sleep 2; done
done
adb forward tcp:9222 localabstract:chrome_devtools_remote > /dev/null
curl --silent --show-error --fail --retry 20 --retry-all-errors --retry-delay 2 http://127.0.0.1:9222/json/version
