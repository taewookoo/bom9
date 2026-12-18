# Pivot Android app

The app shows https://meeting.pivot.it.kr in a WebView and records meetings itself, so recording
keeps going with the screen off and can be started and stopped with the volume keys (three quick
presses) or a Bluetooth headset's play/pause button. The page talks to it through
`window.PivotNative` (`lib/native-recorder.ts`).

## Build

```bash
export JAVA_HOME=~/tools/jdk17 ANDROID_HOME=~/Android/Sdk
./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk
```

The release key is `~/.pivot-android/release.jks` with its passwords in
`~/.pivot-android/signing.properties`. It is not in the repository. Back it up: phones refuse an
update signed with a different key, so losing it means uninstalling and reinstalling the app.

Raise `versionCode` in `app/build.gradle.kts` for every APK handed out.
