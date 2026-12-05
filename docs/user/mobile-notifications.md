# Mobile notifications

Get alerts when threads finish, fail, or need your approval or input. **Settings → Notifications** lets you choose which alerts appear on this device and send a local test notification.

## Background push

- Sign in to **T3 Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- Enable **Publish agent activity** in **Settings → Sharing & access** on the host.
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services).
- GlassCode Android needs a build with a Firebase app registered in the Firebase project used by its T3 Connect relay. The **Background push** row shows whether the device could register. Use **System notification settings** to check the Android **Agent alerts** channel.

When you use a direct connection or background push is unavailable, GlassCode can show thread alerts while receiving live host updates. On Android builds without Firebase push, keeping **Keep connection active while agents run** enabled shows a quiet status notification only while threads are running so completion and limit alerts still arrive with the screen off, then stops automatically once idle.

## Usage limits

Choose alerts for crossing 90% or reaching 100% under **Usage limit notifications**. These use fresh readings from the connected host. For a used quota with a known reset time, the phone can schedule alerts 1 hour before reset, 30 minutes before reset, and at the reported reset time. The latter marks the scheduled time. Open Usage to check the latest balance.

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- A thread alert may be muted while that thread is visible on your phone.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.
