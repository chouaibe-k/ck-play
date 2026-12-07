# CK Play — Personal Android App Store & Direct APK Hub

**Live Storefront:** https://chouaibe-k.github.io/ck-play/

**CK Play** is a personal, Google Play Store-style PWA web storefront for distributing Android `.apk` builds and Windows utilities built by **Chouaibe** with **Antigravity** — with direct 1-tap APK installation (no `.zip` archives, no Google Drive warnings) and instant sharing with friends via link or QR code.

## Features
- **Direct 1-Tap Android APK Downloads**: All `.apk` files are served over HTTPS via GitHub Pages CDN or GitHub Releases.
- **Installable PWA**: Add CK Play to your Android Home Screen so it launches full-screen like Google Play.
- **Live GitHub Releases Auto-Sync**: Automatically detects newer versions, file sizes, release notes, and download counts from linked GitHub repositories.
- **Offline QR Code Sharing**: Share the full store or individual app deep-links (`#app/<id>`) or direct `.apk` download QR codes.
- **Installed & Update Tracker**: Remembers versions downloaded on your device and notifies you when a newer release ships.
- **Built-in Publisher Console (`#console`)**: Drag-and-drop new `.apk` files right in the browser to publish live to GitHub Pages, or export `data/apps.json`.

## Pre-Loaded Apps
| App | Platform | Version | Distribution |
| --- | --- | --- | --- |
| **NovaStream IPTV** | Android APK | v1.4.0 | GitHub Releases (auto-synced) |
| **PhoneCam** | Android APK | v1.0.0 | Direct CK Play CDN (`apks/PhoneCam-Android.apk`) |
| **AegisGuard Security** | Android APK | v1.0.0 | GitHub Releases (auto-synced) |
| **OmniFetch Downloader** | Android APK | v1.0.0 | GitHub Releases (auto-synced) |
| **TorrentPulse** | Android APK | v1.2.0 | Direct CK Play CDN (`apks/TorrentPulse.apk`) |
| **BT Battery Tray** | Windows | v1.0.0 | GitHub Raw Installer |
| **FeatherOS** | Windows / Dual-Boot | v1.0.0 | GitHub Setup Script |
