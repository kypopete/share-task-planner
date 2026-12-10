#!/usr/bin/env bash
# Tap "Continue with Google" in the real release build and dump what Play services logs.
set -uo pipefail
PKG=uk.kypopete.planner
adb install -r planner.apk
echo "== Play services version: $(adb shell dumpsys package com.google.android.gms | grep -m1 versionName)"
dismiss_anr() {
  for i in 1 2 3; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    if adb shell cat /sdcard/ui.xml | grep -q "isn't responding"; then
      echo "== dismissing ANR dialog"; FOUND_TEXT='Close app'; tap_text 'text="Close app"'; sleep 5
    else return 0; fi
  done
}
sleep 30  # let the freshly booted emulator settle
# The emulator's Pixel Launcher keeps hanging (ANR dialog over everything); we don't need it.
adb shell pm disable-user --user 0 com.google.android.apps.nexuslauncher || true
adb shell am force-stop com.google.android.apps.nexuslauncher || true
sleep 5

tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  local b
  b=$(adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -F "$1" | grep -o 'bounds="[^"]*"' | head -1 | grep -o '[0-9]\+')
  if [ -z "$b" ]; then echo "!! '$1' not found on screen"; adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -o 'text="[^"]\+"' | head -30; return 1; fi
  set -- $b
  echo "== tapping '$FOUND_TEXT' at $(( ($1+$3)/2 )),$(( ($2+$4)/2 ))"
  adb shell input tap $(( ($1+$3)/2 )) $(( ($2+$4)/2 ))
}
dismiss_anr
adb logcat -c
adb shell am start -W -n $PKG/.MainActivity
for i in $(seq 1 12); do
  sleep 5; dismiss_anr
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb shell cat /sdcard/ui.xml | grep -q "Continue with Google" && break
done
FOUND_TEXT="Continue with Google"
tap_text "Continue with Google"
sleep 15
dismiss_anr

echo "== Text on screen after tapping:"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
adb shell cat /sdcard/ui.xml | tr '>' '\n' | grep -o 'text="[^"]\+"' | head -40
echo "== Focused window: $(adb shell dumpsys window | grep -m1 mCurrentFocus)"

echo "== Relevant logcat:"
adb logcat -d > logcat.txt
grep -iE "PlannerGoogle|GetCredential|GoogleId|DEVELOPER_ERROR|ApiException|28444|Developer console|oauth|client.?id|Capacitor|Auth\.Api|SignInWithGoogle|BeginSignIn|credman|identitycredentials" logcat.txt | grep -viE "PrefCtrlListHelper|StrictMode|SliceDataConverter|IndexDataConverter|PlatformConfigurator|RescueParty" | tail -80
echo "== app process log:"
APPPID=$(adb shell pidof $PKG)
[ -n "$APPPID" ] && grep " $APPPID " logcat.txt | grep -viE "StrictMode|nativeloader" | tail -60
exit 0
