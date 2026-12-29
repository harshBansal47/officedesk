#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use rusqlite::{types::ValueRef, Connection, DatabaseName, OpenFlags};
use serde_json::{Map, Value};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use tauri::{Manager, State};

struct Db { conn: Mutex<Connection>, dir: PathBuf }
type R<T> = Result<T, String>;
fn s<E: std::fmt::Display>(e: E) -> String { e.to_string() }

const SCHEMA: &str = "
BEGIN;
CREATE TABLE IF NOT EXISTS business(name TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', tax_rate REAL NOT NULL DEFAULT 0);
INSERT INTO business(name) SELECT '' WHERE NOT EXISTS(SELECT 1 FROM business);
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, address TEXT);
CREATE TABLE IF NOT EXISTS services(id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL DEFAULT (date('now','localtime')),
 customer TEXT NOT NULL, items TEXT NOT NULL, tax INTEGER NOT NULL, total INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0);
PRAGMA user_version = 1;
COMMIT;";

const V2: &str = "
BEGIN;
ALTER TABLE services ADD COLUMN checklist TEXT NOT NULL DEFAULT '';
CREATE TABLE jobs(id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL DEFAULT (date('now','localtime')), customer TEXT NOT NULL, items TEXT NOT NULL);
ALTER TABLE invoices ADD COLUMN job_id INTEGER;
CREATE UNIQUE INDEX invoice_job ON invoices(job_id);
PRAGMA user_version = 2;
COMMIT;";

fn version(c: &Connection) -> R<i64> { c.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(s) }

fn migrate(c: &Connection) -> R<()> {
    if version(c)? > 2 { return Err("This data is from a newer version of OfficeDesk.".into()); }
    if version(c)? == 0 { c.execute_batch(SCHEMA).map_err(s)?; }
    if version(c)? == 1 { c.execute_batch(V2).map_err(s)?; }
    Ok(())
}

#[tauri::command]
fn query(db: State<Db>, sql: String, params: Vec<Value>) -> R<Vec<Map<String, Value>>> {
    let conn = db.conn.lock().map_err(s)?;
    let mut st = conn.prepare(&sql).map_err(s)?;
    let names: Vec<String> = st.column_names().iter().map(|n| n.to_string()).collect();
    let args = params.into_iter().map(|v| match v {
        Value::Null => rusqlite::types::Value::Null,
        Value::String(t) => t.into(),
        Value::Number(n) => match n.as_i64() { Some(i) => i.into(), None => n.as_f64().unwrap_or(0.0).into() },
        other => other.to_string().into(),
    });
    let mut rows = st.query(rusqlite::params_from_iter(args)).map_err(s)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(s)? {
        let mut m = Map::new();
        for (i, n) in names.iter().enumerate() {
            let v = match row.get_ref(i).map_err(s)? {
                ValueRef::Integer(x) => x.into(),
                ValueRef::Real(x) => x.into(),
                ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned().into(),
                _ => Value::Null,
            };
            m.insert(n.clone(), v);
        }
        out.push(m);
    }
    Ok(out)
}

fn save_copy(conn: &Connection, dir: &Path, prefix: &str) -> R<()> {
    fs::create_dir_all(dir).map_err(s)?;
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%d-%H%M%f','now','localtime')", [], |r| r.get(0)).map_err(s)?;
    let file = dir.join(format!("{prefix}-{stamp}.db"));
    conn.execute("VACUUM INTO ?1", [file.to_string_lossy()]).map_err(s)?;
    Ok(())
}

fn validate(path: &str) -> R<()> {
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(s)?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(s)?;
    let v = version(&c)?;
    if v == 2 {
        for sql in ["SELECT checklist FROM services", "SELECT job_id FROM invoices", "SELECT id,date,customer,items FROM jobs"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    for sql in ["SELECT name,contact,tax_rate FROM business", "SELECT id,name,phone,email,address FROM customers",
        "SELECT id,name,price FROM services", "SELECT id,date,customer,items,tax,total,paid FROM invoices"] {
        c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if check != "ok" || !(1..=2).contains(&v) { return Err("This backup is damaged or from another version.".into()); }
    Ok(())
}

#[tauri::command]
fn backup(db: State<Db>, dir: String) -> R<()> {
    save_copy(&*db.conn.lock().map_err(s)?, Path::new(&dir), "officedesk-backup")
}

#[tauri::command]
fn restore(db: State<Db>, path: String) -> R<()> {
    validate(&path)?;
    let mut conn = db.conn.lock().map_err(s)?;
    save_copy(&conn, &db.dir.join("backups"), "before-restore")?;
    conn.restore(DatabaseName::Main, &path, None::<fn(rusqlite::backup::Progress)>).map_err(s)?;
    migrate(&conn)
}

#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> R<()> { window.print().map_err(s) }

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let file = dir.join("officedesk.db");
            let existed = file.exists();
            let conn = Connection::open(&file)?;
            if existed { save_copy(&conn, &dir.join("backups"), "auto")?; }
            migrate(&conn)?;
            app.manage(Db { conn: Mutex::new(conn), dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![query, backup, restore, print_page])
        .run(tauri::generate_context!())
        .expect("OfficeDesk could not start");
}
