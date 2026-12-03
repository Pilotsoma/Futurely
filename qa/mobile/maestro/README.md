# Maestro flows (Android emulator) — authored, NOT executed in this run

The QA container has no KVM and no Android SDK, so no emulator could be started. These flows are ready
for a machine with an emulator and a dev build of `nextstep-mobile` (`npx expo run:android`).
The same screens were exercised through the Expo web export instead (`qa/mobile/web/`).

Run (env values come from `qa/.env.test`; never commit them):

    export $(grep -v '^#' ../../.env.test | xargs)   # MF_TEST_EMAIL, MF_TEST_PASSWORD, HAC_* ...
    maestro test -e QA_EMAIL=qa+$(date +%s)@myfuturely.ai -e QA_PASSWORD=$QA_ACCOUNT_PASSWORD \
      -e MF_TEST_EMAIL=$MF_TEST_EMAIL -e MF_TEST_PASSWORD=$MF_TEST_PASSWORD .
    adb logcat --pid=$(adb shell pidof ai.myfuturely.app) > ../../artifacts/mobile/logcat-$(date +%s).txt

Flow 06 performs a REAL HAC login. Only run it if the run-wide HAC budget (3 logins, >= 60 s apart,
qa/artifacts/hac-budget.json) has a login left, and stop on any lockout / captcha / 429.
Signup OTP: with no email provider the backend logs the code; read it from the backend log and pass it
with `-e OTP=...` (flow 02 pauses on the code screen for that).
