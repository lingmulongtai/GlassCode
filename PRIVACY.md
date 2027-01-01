# trine Privacy Policy

**Effective Date:** January 2, 2027

**trine** (formerly GlassCode) is an independent, unofficial open-source fork of [T3 Code](https://github.com/pingdotgg/t3code), maintained at [github.com/lingmulongtai/GlassCode](https://github.com/lingmulongtai/GlassCode).

## 1. Data Collected by trine Maintainers

The trine maintainer does **not** operate proprietary analytics servers, ad networks, or user-tracking backends, and does **not** sell or share personal data.

## 2. Data Stored Locally on Your Device

trine stores the following data locally on your device (using iOS Keychain / Android Keystore and local app storage):

- Connection profiles, host endpoints, and pairing credentials for your self-hosted T3 Code servers and optional Threebot gateways.
- UI preferences (theme, Liquid Glass appearance, app icon style, companion look, fonts, device frame settings, notification preferences).
- Local thread cache and optional downloaded offline speech recognition models.

You can clear this data at any time by signing out, removing environments in Settings, or uninstalling the app.

## 3. Connections Initiated by You

trine only communicates over the network with services you choose to use:

- **Your Own T3 Code Server(s) & Optional Threebot Gateway**: Prompts, thread history, companion status, terminal/device streams, system monitor stats, and GitHub dashboard data travel directly between the app and the server(s) you pair over LAN, Tailscale, or a relay you configure.
- **Optional T3 Connect / Clerk Relay**: If you opt in to T3 Connect relay sign-in, authentication and relay traffic are handled by those providers under their respective privacy policies.
- **Optional Daily Wallpapers (Unsplash)**: When daily wallpapers are enabled, the app fetches background photos from Unsplash.
- **Optional App Updates (Android)**: Android builds check GitHub Releases for new trine versions.

## 4. Device Permissions

trine requests permissions only for the features you invoke:

- **Local Network**: Discover and connect to T3 Code servers on your LAN or Tailscale network.
- **Camera**: Scan pairing QR codes and capture photos or videos to attach to chats.
- **Microphone**: Record voice dictation for chat prompts.
- **Photo Library (Add Only)**: Save images or videos from threads to your photo library when requested.
- **Background Audio**: Keep Picture-in-Picture and audio/dictation sessions active when switching apps.
- **Notifications**: Deliver optional agent completion and usage alerts.

## 5. Contact

For privacy questions or requests, please open an issue at:
https://github.com/lingmulongtai/GlassCode/issues
