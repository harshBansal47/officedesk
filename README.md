# OfficeDesk

## Build the Windows installer

(macOS and Linux are covered further down.)
On Windows x64 with Node 22, Rust (MSVC) and Microsoft C++ Build Tools: `npm install`, then `npm run installer`.
Output: `src-tauri/target/release/bundle/nsis/`. Or push to GitHub and download the workflow artifact.
Commit `package-lock.json` and `Cargo.lock` after the first build so later builds are repeatable.
Customers who install it need none of these tools.

## Data

Database: `officedesk.db` in `%APPDATA%\com.officedesk.desktop` (Windows), `~/Library/Application Support/com.officedesk.desktop` (macOS) or `~/.local/share/com.officedesk.desktop` (Linux). A copy is made in `backups\` at each launch.
Those copies are on the same disk, so also back up to a USB drive from Settings.
The uninstaller keeps data unless the user ticks its "Delete application data" box.

## Code signing

Unsigned installers trigger Windows SmartScreen warnings. For sale, get an OV code-signing certificate
or a cloud signing service, and set `bundle.windows.signCommand` (or `certificateThumbprint`) in `tauri.conf.json`.

## Release checklist (not yet run)

Install offline on a clean PC; add records; restart; back up and restore; try restoring a wrong file;
save an invoice PDF; uninstall and confirm the database remains.

## Not built yet

Dashboard, estimates and order status, expenses, reports, CSV/Excel import and export,
editing or deleting records, payment history, and an in-app "delete all data" button.

## macOS and Linux

Build each on its own system, or let the GitHub workflow build all three.

- macOS (Xcode command line tools): `rustup target add x86_64-apple-darwin aarch64-apple-darwin`, then
  `npm run installer -- --target universal-apple-darwin --bundles dmg` (Intel and Apple silicon).
- Linux (Ubuntu 22.04): install the packages listed in the workflow, then `npm run installer -- --bundles deb,appimage`.

For sale on macOS you need an Apple Developer ID certificate and notarization, or Gatekeeper blocks the app.
Offline Linux users should get the AppImage, since installing the .deb may need to download libraries.
Removing the app on macOS or Linux leaves the data folder in place.

## Documentation

- [Developer guide](DEVELOPER.md)
- [Customer guide](CUSTOMER-README.md)
