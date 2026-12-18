# Pivot Android app

The app shows https://meeting.pivot.it.kr in a WebView and records meetings itself, so recording
keeps going with the screen off and is driven by the volume-down key: two presses start, then one
press pauses or resumes and three presses stop. A Bluetooth headset's play/pause button starts and
stops. The standby notification shows the last press it saw, which tells whether a phone delivers
the key with the screen off. The page talks to it through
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
