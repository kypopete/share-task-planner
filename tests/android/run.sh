#!/usr/bin/env bash
# Called inside reactivecircus/android-emulator-runner once the emulator has booted.
set -euo pipefail
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
# Reminders need notification permission (Android 13+); grant it rather than tapping the dialog
adb shell pm grant uk.kypopete.planner android.permission.POST_NOTIFICATIONS || true
# A freshly booted emulator sometimes has no network for a while: wait until it can reach the
# host (Firebase emulators on 10.0.2.2) before starting, so a slow boot isn't reported as an app bug.
for i in $(seq 1 60); do
  adb shell "ping -c 1 -W 2 10.0.2.2" >/dev/null 2>&1 && adb shell "ping -c 1 -W 2 8.8.8.8" >/dev/null 2>&1 && break
  echo "waiting for emulator network ($i)"; sleep 3
done
sleep 5
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
node tests/android/smoke.mjs
