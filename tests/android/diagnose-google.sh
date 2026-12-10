#!/usr/bin/env bash
# Tap "Continue with Google" in the real release build and dump what Play services logs.
set -uo pipefail
PKG=uk.kypopete.planner
adb install -r planner.apk
echo "== Play services version: $(adb shell dumpsys package com.google.android.gms | grep -m1 versionName)"
adb logcat -c
adb shell am start -W -n $PKG/.MainActivity
sleep 12

tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b
  b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -F "$1" | grep -o 'bounds="[^"]*"' | head -1 | grep -o '[0-9]\+')
  if [ -z "$b" ]; then echo "!! '$1' not found on screen"; adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -o 'text="[^"]\+"' | head -30; return 1; fi
  set -- $b
  echo "== tapping '$FOUND_TEXT' at $(( ($1+$3)/2 )),$(( ($2+$4)/2 ))"
  adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 ))
}
FOUND_TEXT="Continue with Google"
tap_text "Continue with Google"
sleep 12

echo "== Text on screen after tapping:"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -o 'text="[^"]\+"' | head -40
echo "== Focused window: $(adb shell dumpsys window | grep -m1 mCurrentFocus)"

echo "== Relevant logcat:"
adb logcat -d | grep -iE "PlannerGoogle|Credential|GoogleId|SignIn|Auth\.Api|DEVELOPER_ERROR|ApiException|28444|16:|10:|oauth|client id|IdentityCredential|Capacitor/Console|chromium" | grep -v "^--------" | tail -120
exit 0
