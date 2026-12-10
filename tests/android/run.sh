#!/usr/bin/env bash
# Called inside reactivecircus/android-emulator-runner once the emulator has booted.
set -euo pipefail
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
node tests/android/smoke.mjs
