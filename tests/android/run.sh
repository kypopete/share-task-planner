#!/usr/bin/env bash
# Called inside reactivecircus/android-emulator-runner once the emulator has booted.
set -euo pipefail
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
# Reminders need notification permission (Android 13+); grant it rather than tapping the dialog
adb shell pm grant uk.kypopete.planner android.permission.POST_NOTIFICATIONS || true
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
node tests/android/smoke.mjs
