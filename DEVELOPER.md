# OfficeDesk developer guide

Status: version 0.1.0. The code has not been compiled or tested yet, and there are no automated tests.

## 1. Overview

Offline desktop app for a small business: customers, services, invoices, payments, backup and restore.

| Layer            | Technology                                        |
| ---------------- | ------------------------------------------------- |
| Shell            | Tauri 2                                           |
| Interface        | React 18, TypeScript, Tailwind CSS 4, Vite 6      |
| Storage          | SQLite through `rusqlite` (compiled into the app) |
| PDF and printing | System print dialog                               |

There is no server, account or network API.

## 2. Project layout

| Path                                  | Contents                                   |
| ------------------------------------- | ------------------------------------------ |
| `src/App.tsx`                         | All screens and business logic             |
| `src/main.tsx`, `src/index.css`       | React entry point, global and print styles |
| `src-tauri/src/main.rs`               | Database setup, schema, commands           |
| `src-tauri/tauri.conf.json`           | Window, security policy, packaging         |
| `src-tauri/capabilities/default.json` | Permissions granted to the interface       |
| `.github/workflows/installers.yml`    | Builds for Windows, macOS, Linux           |
| `app-icon.svg`                        | Source for all icons                       |

## 3. Setup

All systems need Node 22 and stable Rust.

- Windows: Microsoft C++ Build Tools and WebView2.
- macOS: Xcode command line tools.
- Ubuntu 22.04: `sudo apt-get install build-essential libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

First run:

    npm install
    npm run tauri icon app-icon.svg
    npm run tauri dev

The icon step is required before the first build. `npm run dev` alone opens only the web interface, where database calls fail.

Development runs use the same data folder as an installed copy. Back up real data first, or change `identifier` while developing.

## 4. Commands (interface to Rust)

| Command      | Arguments       | Purpose                                                |
| ------------ | --------------- | ------------------------------------------------------ |
| `query`      | `sql`, `params` | Runs one SQL statement and returns rows                |
| `backup`     | `dir`           | Writes a timestamped copy of the database              |
| `restore`    | `path`          | Validates a backup, saves a safety copy, then restores |
| `print_page` | none            | Opens the print dialog                                 |

`query` accepts any SQL from the interface. Always pass values as `params`. Do not load remote content into the window; replace `query` with specific commands if that ever becomes necessary. Boolean parameters are stored as text, so use 0 and 1. Binary columns are returned as null.

## 5. Database

Money is stored as whole cents.

| Table                | Columns                                                   |
| -------------------- | --------------------------------------------------------- |
| `business` (one row) | `name`, `contact`, `tax_rate` (percent)                   |
| `customers`          | `id`, `name`, `phone`, `email`, `address`                 |
| `services`           | `id`, `name`, `price`                                     |
| `invoices`           | `id`, `date`, `customer`, `items`, `tax`, `total`, `paid` |

`invoices.customer` and `invoices.items` are copies taken when the invoice is created, so later price changes do not alter old invoices. `items` is JSON: `[{key, name, price, qty}]`.

Calculation: each line is `round(qty × price)`, tax is `round(subtotal × tax_rate / 100)`, total is subtotal plus tax. All lines are taxed.

### Jobs and checklists (schema version 2)

`services.checklist` holds one task per line. `jobs` has `id`, `date`, `customer` and `items`, where each item carries its own copy of the tasks (`[{key, text, done}]`). `invoices.job_id` is unique, so a job can be billed only once. The screen is in `src/Jobs.tsx`.

### Changing the schema

`migrate()` upgrades by `user_version` at startup and after a restore, and refuses newer data. For a new version, add a step there and extend `validate()`.

## 6. Data and backups

Folder: `%APPDATA%\com.officedesk.desktop` (Windows), `~/Library/Application Support/com.officedesk.desktop` (macOS), `~/.local/share/com.officedesk.desktop` (Linux).

| File                          | Created                                   |
| ----------------------------- | ----------------------------------------- |
| `officedesk.db`               | First launch                              |
| `backups/auto-*.db`           | Each later launch, before the schema step |
| `backups/before-restore-*.db` | Before each restore                       |
| `officedesk-backup-*.db`      | Manual backup, in the chosen folder       |

Restore checks SQLite integrity, the schema version and the expected columns.

## 7. Building and releasing

| System  | Command                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `npm run installer -- --bundles nsis`                                                                                                   |
| macOS   | `rustup target add x86_64-apple-darwin aarch64-apple-darwin`, then `npm run installer -- --target universal-apple-darwin --bundles dmg` |
| Linux   | `npm run installer -- --bundles deb,appimage`                                                                                           |

Output is under `src-tauri/target/`, in a `bundle` folder. The GitHub workflow runs on every push and can be started by hand.

For each release:

1. Set the same version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Commit `package-lock.json` and `src-tauri/Cargo.lock`.
3. Sign the builds: a code-signing certificate or signing service on Windows; Developer ID and notarization on macOS.
4. Run the checklist below on each system.
5. Send customers the installer with `CUSTOMER-README.md`.

There is no automatic update. Customers install new versions themselves.

## 8. Test checklist

- Install and open with the network disconnected.
- Add business details, a customer and a service; restart and confirm they remain.
- Create an invoice with tax; check the arithmetic; save it as PDF.
- Change a service price and confirm the old invoice is unchanged.
- Back up, add a record, restore, and confirm the record is gone.
- Try to restore an unrelated file and confirm it is refused.
- Uninstall, reinstall and confirm the data remains.

## 9. Known limitations

- No editing or deleting of customers, invoices or service names.
- No dashboard, estimates, orders, job deletion, expenses, reports, CSV/Excel transfer or in-app data deletion.
- Payments are a single running total, with no history or overpayment check.
- Automatic backups are never pruned, so the folder keeps growing.
- A damaged database stops the app from starting, with no message on screen.
- Two copies of the app can be opened at once.
- A cleared price field saves as 0. A negative price is rejected without a message.

## 10. Interface architecture (redesign)

- Design tokens and base controls: `src/index.css`. Shared components: `src/ui.tsx`.
- `src/Invoices.tsx` and `src/Jobs.tsx` are feature modules. Customers, Services and Settings are still in `App.tsx`.
- Modules stay mounted and hidden, so drafts survive navigation. Closing the app discards them without warning.
- No new dependencies, commands or schema changes.
- Still to do: searchable comboboxes, quick-add, drawers and dialogs, extracting the remaining modules.
- Needs schema changes: invoice due dates and overdue status, payment history, voiding invoices, job status beyond billed.
