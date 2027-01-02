#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use rusqlite::{types::ValueRef, Connection, DatabaseName, OpenFlags};
use serde_json::{Map, Value};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use tauri::{Manager, State};

struct Db { conn: Mutex<Connection>, dir: PathBuf }
type R<T> = Result<T, String>;
// Newest database version. Raise it together with each new upgrade step.
const LATEST: i64 = 16;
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

const V3: &str = "
BEGIN;
ALTER TABLE business ADD COLUMN website TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN tax_id TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN owner_name TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN tax_name TEXT NOT NULL DEFAULT 'Tax';
ALTER TABLE business ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE business ADD COLUMN locale TEXT NOT NULL DEFAULT 'en-US';
ALTER TABLE business ADD COLUMN payment_instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN terms TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN logo_data TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN signature_data TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN due_date TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN payment_terms TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN tax_name TEXT NOT NULL DEFAULT 'Tax';
ALTER TABLE invoices ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN extra_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN extra_charge_label TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE invoices ADD COLUMN locale TEXT NOT NULL DEFAULT 'en-US';
ALTER TABLE invoices ADD COLUMN payment_instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN terms TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN show_signature INTEGER NOT NULL DEFAULT 0;
PRAGMA user_version = 3;
COMMIT;";

const V4: &str = "
BEGIN;
ALTER TABLE business ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE business ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN company TEXT NOT NULL DEFAULT '';
PRAGMA user_version = 4;
COMMIT;";

const V5: &str = "
BEGIN;
ALTER TABLE services ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE services ADD COLUMN materials TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN status TEXT NOT NULL DEFAULT 'Created';
ALTER TABLE jobs ADD COLUMN scheduled_at TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN assigned_technician TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN actual_started_at TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN completed_at TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN work_performed TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN observations TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN materials_used TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN additional_work TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN recommendations TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN show_owner_signature INTEGER NOT NULL DEFAULT 1;
ALTER TABLE jobs ADD COLUMN technician_signature TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN customer_signature TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN customer_signature_name TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN customer_signed_at TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN customer_approved INTEGER NOT NULL DEFAULT 0;
CREATE TABLE job_photos(id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, label TEXT NOT NULL DEFAULT 'Before', image_data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
PRAGMA user_version = 5;
COMMIT;";

const V6: &str = "
BEGIN;
ALTER TABLE invoices ADD COLUMN voided_at TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN customer_id INTEGER;
ALTER TABLE jobs ADD COLUMN customer_id INTEGER;
CREATE TABLE payments(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL, amount INTEGER NOT NULL, date TEXT NOT NULL DEFAULT (date('now','localtime')));
UPDATE jobs SET customer_id=(SELECT CASE WHEN COUNT(*)=1 THEN MIN(c.id) END FROM customers c WHERE instr(jobs.customer||char(10),'Name: '||trim(c.name)||char(10))=1 OR instr(jobs.customer||char(10),c.name||char(10))=1);
UPDATE invoices SET customer_id=(SELECT CASE WHEN COUNT(*)=1 THEN MIN(c.id) END FROM customers c WHERE instr(invoices.customer||char(10),'Name: '||trim(c.name)||char(10))=1 OR instr(invoices.customer||char(10),c.name||char(10))=1);
CREATE TRIGGER payment_log AFTER UPDATE OF paid ON invoices WHEN NEW.paid<>OLD.paid BEGIN INSERT INTO payments(invoice_id,amount) VALUES(NEW.id,NEW.paid-OLD.paid); END;
CREATE TRIGGER invoice_customer AFTER INSERT ON invoices WHEN NEW.customer_id IS NULL AND NEW.job_id IS NOT NULL BEGIN UPDATE invoices SET customer_id=(SELECT customer_id FROM jobs WHERE id=NEW.job_id) WHERE id=NEW.id; END;
PRAGMA user_version = 6;
COMMIT;";

const V7: &str = "
BEGIN;
CREATE TABLE notes(id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, text TEXT NOT NULL, date TEXT NOT NULL DEFAULT (date('now','localtime')), due TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE expenses(id INTEGER PRIMARY KEY, date TEXT NOT NULL, label TEXT NOT NULL, amount INTEGER NOT NULL);
PRAGMA user_version = 7;
COMMIT;";

const V8: &str = "
BEGIN;
ALTER TABLE services ADD COLUMN pricing TEXT NOT NULL DEFAULT 'fixed';
ALTER TABLE services ADD COLUMN unit TEXT NOT NULL DEFAULT '';
CREATE TABLE service_addons(id INTEGER PRIMARY KEY, service_id INTEGER NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL);
PRAGMA user_version = 8;
COMMIT;";

const V9: &str = "
BEGIN;
INSERT INTO invoices(job_id,customer_id,customer,items,tax,total,tax_name,tax_rate,currency,locale,payment_instructions,terms,show_signature) SELECT t.id,t.customer_id,t.customer,t.items,CAST(ROUND(t.sub*b.tax_rate/100.0) AS INTEGER),CAST(t.sub+ROUND(t.sub*b.tax_rate/100.0) AS INTEGER),COALESCE(NULLIF(b.tax_name,''),'Tax'),b.tax_rate,COALESCE(NULLIF(b.currency,''),'USD'),COALESCE(NULLIF(b.locale,''),'en-US'),COALESCE(b.payment_instructions,''),COALESCE(b.terms,''),COALESCE(b.signature_data,'')<>'' FROM (SELECT j.*, (SELECT COALESCE(SUM(ROUND(json_extract(value,'$.qty')*json_extract(value,'$.price'))),0) FROM json_each(j.items)) AS sub FROM jobs j WHERE j.status<>'Cancelled' AND NOT EXISTS(SELECT 1 FROM invoices i WHERE i.job_id=j.id)) t, (SELECT * FROM business LIMIT 1) b;
CREATE TRIGGER job_receipt AFTER INSERT ON jobs BEGIN INSERT INTO invoices(job_id,customer_id,customer,items,tax,total,tax_name,tax_rate,currency,locale,payment_instructions,terms,show_signature) SELECT NEW.id,NEW.customer_id,NEW.customer,NEW.items,CAST(ROUND(t.sub*b.tax_rate/100.0) AS INTEGER),CAST(t.sub+ROUND(t.sub*b.tax_rate/100.0) AS INTEGER),COALESCE(NULLIF(b.tax_name,''),'Tax'),b.tax_rate,COALESCE(NULLIF(b.currency,''),'USD'),COALESCE(NULLIF(b.locale,''),'en-US'),COALESCE(b.payment_instructions,''),COALESCE(b.terms,''),COALESCE(b.signature_data,'')<>'' FROM (SELECT (SELECT COALESCE(SUM(ROUND(json_extract(value,'$.qty')*json_extract(value,'$.price'))),0) FROM json_each(NEW.items)) AS sub) t, (SELECT * FROM business LIMIT 1) b; END;
CREATE TRIGGER job_receipt_update AFTER UPDATE OF items ON jobs BEGIN UPDATE invoices SET items=NEW.items, tax=CAST(ROUND((SELECT COALESCE(SUM(ROUND(json_extract(value,'$.qty')*json_extract(value,'$.price'))),0) FROM json_each(NEW.items))*tax_rate/100.0) AS INTEGER), total=CAST((SELECT COALESCE(SUM(ROUND(json_extract(value,'$.qty')*json_extract(value,'$.price'))),0) FROM json_each(NEW.items))+ROUND((SELECT COALESCE(SUM(ROUND(json_extract(value,'$.qty')*json_extract(value,'$.price'))),0) FROM json_each(NEW.items))*tax_rate/100.0) AS INTEGER) WHERE job_id=NEW.id; END;
CREATE TRIGGER job_cancel AFTER UPDATE OF status ON jobs BEGIN UPDATE invoices SET voided_at=CASE WHEN NEW.status='Cancelled' THEN datetime('now','localtime') ELSE '' END WHERE job_id=NEW.id; END;
PRAGMA user_version = 9;
COMMIT;";

const V10: &str = "
BEGIN;
CREATE TABLE technicians(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', signature_data TEXT NOT NULL DEFAULT '');
ALTER TABLE jobs ADD COLUMN technician_id INTEGER REFERENCES technicians(id) ON DELETE SET NULL;
UPDATE jobs SET technician_id=(SELECT id FROM technicians WHERE lower(trim(name))=lower(trim(jobs.assigned_technician)) ORDER BY id LIMIT 1) WHERE trim(assigned_technician)<>'';
PRAGMA user_version = 10;
COMMIT;";

const V11: &str = "
BEGIN;
ALTER TABLE technicians ADD COLUMN photo_data TEXT NOT NULL DEFAULT '';
PRAGMA user_version = 11;
COMMIT;";

const V12: &str = "
BEGIN;
ALTER TABLE jobs ADD COLUMN order_number TEXT NOT NULL DEFAULT '';
ALTER TABLE invoices ADD COLUMN invoice_number TEXT NOT NULL DEFAULT '';
UPDATE jobs SET order_number='ORD-' || replace(substr(date,1,10),'-','') || '-' || printf('%04d',(SELECT COUNT(*) FROM jobs prior WHERE prior.date=jobs.date AND prior.id<=jobs.id));
UPDATE invoices SET invoice_number='INV-' || replace(substr(date,1,10),'-','') || '-' || printf('%04d',(SELECT COUNT(*) FROM invoices prior WHERE prior.date=invoices.date AND prior.id<=invoices.id));
CREATE TRIGGER job_number AFTER INSERT ON jobs WHEN NEW.order_number='' BEGIN
 UPDATE jobs SET order_number='ORD-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT COUNT(*) FROM jobs WHERE substr(date,1,10)=substr(NEW.date,1,10))) WHERE id=NEW.id;
END;
CREATE TRIGGER invoice_number AFTER INSERT ON invoices WHEN NEW.invoice_number='' BEGIN
 UPDATE invoices SET invoice_number='INV-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT COUNT(*) FROM invoices WHERE substr(date,1,10)=substr(NEW.date,1,10))) WHERE id=NEW.id;
END;
PRAGMA user_version = 12;
COMMIT;";

const V13: &str = "
BEGIN;
DROP TRIGGER IF EXISTS job_receipt;
DROP TRIGGER IF EXISTS job_number;
DROP TRIGGER IF EXISTS invoice_number;
CREATE TABLE IF NOT EXISTS document_sequences(kind TEXT NOT NULL,date_key TEXT NOT NULL,last_number INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(kind,date_key));
INSERT INTO document_sequences(kind,date_key,last_number)
SELECT 'order',replace(substr(date,1,10),'-',''),COALESCE(MAX(CAST(substr(order_number,-4) AS INTEGER)),0) FROM jobs WHERE order_number<>'' GROUP BY replace(substr(date,1,10),'-','')
ON CONFLICT(kind,date_key) DO UPDATE SET last_number=MAX(last_number,excluded.last_number);
INSERT INTO document_sequences(kind,date_key,last_number)
SELECT 'invoice',replace(substr(date,1,10),'-',''),COALESCE(MAX(CAST(substr(invoice_number,-4) AS INTEGER)),0) FROM invoices WHERE invoice_number<>'' GROUP BY replace(substr(date,1,10),'-','')
ON CONFLICT(kind,date_key) DO UPDATE SET last_number=MAX(last_number,excluded.last_number);
CREATE TRIGGER job_number AFTER INSERT ON jobs WHEN NEW.order_number='' BEGIN
 INSERT INTO document_sequences(kind,date_key,last_number) VALUES('order',replace(substr(NEW.date,1,10),'-',''),1)
 ON CONFLICT(kind,date_key) DO UPDATE SET last_number=last_number+1;
 UPDATE jobs SET order_number='ORD-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT last_number FROM document_sequences WHERE kind='order' AND date_key=replace(substr(NEW.date,1,10),'-',''))) WHERE id=NEW.id;
END;
CREATE TRIGGER invoice_number AFTER INSERT ON invoices WHEN NEW.invoice_number='' BEGIN
 INSERT INTO document_sequences(kind,date_key,last_number) VALUES('invoice',replace(substr(NEW.date,1,10),'-',''),1)
 ON CONFLICT(kind,date_key) DO UPDATE SET last_number=last_number+1;
 UPDATE invoices SET invoice_number='INV-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT last_number FROM document_sequences WHERE kind='invoice' AND date_key=replace(substr(NEW.date,1,10),'-',''))) WHERE id=NEW.id;
END;
PRAGMA user_version = 13;
COMMIT;";

const V14: &str = "
BEGIN;
DROP TRIGGER IF EXISTS job_number;
DROP TRIGGER IF EXISTS invoice_number;
CREATE TABLE IF NOT EXISTS document_sequences(kind TEXT NOT NULL,date_key TEXT NOT NULL,last_number INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(kind,date_key));
INSERT INTO document_sequences(kind,date_key,last_number)
SELECT 'order',replace(substr(date,1,10),'-',''),COALESCE(MAX(CAST(substr(order_number,-4) AS INTEGER)),0) FROM jobs WHERE order_number<>'' GROUP BY replace(substr(date,1,10),'-','')
ON CONFLICT(kind,date_key) DO UPDATE SET last_number=MAX(last_number,excluded.last_number);
INSERT INTO document_sequences(kind,date_key,last_number)
SELECT 'invoice',replace(substr(date,1,10),'-',''),COALESCE(MAX(CAST(substr(invoice_number,-4) AS INTEGER)),0) FROM invoices WHERE invoice_number<>'' GROUP BY replace(substr(date,1,10),'-','')
ON CONFLICT(kind,date_key) DO UPDATE SET last_number=MAX(last_number,excluded.last_number);
CREATE TRIGGER job_number AFTER INSERT ON jobs WHEN NEW.order_number='' BEGIN
 INSERT INTO document_sequences(kind,date_key,last_number) VALUES('order',replace(substr(NEW.date,1,10),'-',''),1)
 ON CONFLICT(kind,date_key) DO UPDATE SET last_number=last_number+1;
 UPDATE jobs SET order_number='ORD-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT last_number FROM document_sequences WHERE kind='order' AND date_key=replace(substr(NEW.date,1,10),'-',''))) WHERE id=NEW.id;
END;
CREATE TRIGGER invoice_number AFTER INSERT ON invoices WHEN NEW.invoice_number='' BEGIN
 INSERT INTO document_sequences(kind,date_key,last_number) VALUES('invoice',replace(substr(NEW.date,1,10),'-',''),1)
 ON CONFLICT(kind,date_key) DO UPDATE SET last_number=last_number+1;
 UPDATE invoices SET invoice_number='INV-' || replace(substr(NEW.date,1,10),'-','') || '-' || printf('%04d',(SELECT last_number FROM document_sequences WHERE kind='invoice' AND date_key=replace(substr(NEW.date,1,10),'-',''))) WHERE id=NEW.id;
END;
PRAGMA user_version = 14;
COMMIT;";

const V15: &str = "
BEGIN;
CREATE TABLE IF NOT EXISTS expense_categories(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 is_default INTEGER NOT NULL DEFAULT 0,
 is_active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
INSERT OR IGNORE INTO expense_categories(id,name,description,is_default,is_active) VALUES
 (1,'Rent','',1,1),
 (2,'Salaries and Wages','',1,1),
 (3,'Utilities','',1,1),
 (4,'Fuel and Transportation','',1,1),
 (5,'Tools and Equipment','',1,1),
 (6,'Materials and Supplies','',1,1),
 (7,'Marketing','',1,1),
 (8,'Maintenance and Repairs','',1,1),
 (9,'Insurance','',1,1),
 (10,'Office Supplies','',1,1),
 (11,'Other','',1,1);
ALTER TABLE expenses ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN expense_date TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN category_id INTEGER;
ALTER TABLE expenses ADD COLUMN payment_method TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN vendor TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN job_id INTEGER;
ALTER TABLE expenses ADD COLUMN receipt_path TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
UPDATE expenses SET title=CASE WHEN trim(COALESCE(label,''))<>'' THEN trim(label) ELSE 'Expense' END;
UPDATE expenses SET expense_date=CASE WHEN trim(COALESCE(expense_date,''))<>'' THEN expense_date ELSE CASE WHEN trim(COALESCE(date,''))<>'' THEN date ELSE date('now','localtime') END END;
UPDATE expenses SET category_id=11 WHERE category_id IS NULL;
UPDATE expenses SET created_at=COALESCE(NULLIF(created_at,''),datetime('now','localtime'));
UPDATE expenses SET updated_at=COALESCE(NULLIF(updated_at,''),datetime('now','localtime'));
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category_id);
CREATE INDEX IF NOT EXISTS idx_expenses_job ON expenses(job_id);
PRAGMA user_version = 15;
COMMIT;";

const V16: &str = "
BEGIN;
DROP TRIGGER IF EXISTS expense_category_insert_check;
DROP TRIGGER IF EXISTS expense_category_update_check;
DROP TRIGGER IF EXISTS expense_job_insert_check;
DROP TRIGGER IF EXISTS expense_job_update_check;
DROP TRIGGER IF EXISTS expense_category_delete_guard;
CREATE TRIGGER expense_category_insert_check BEFORE INSERT ON expenses WHEN NEW.category_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expense_categories WHERE id=NEW.category_id) BEGIN SELECT RAISE(ABORT,'Invalid expense category'); END;
CREATE TRIGGER expense_category_update_check BEFORE UPDATE OF category_id ON expenses WHEN NEW.category_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM expense_categories WHERE id=NEW.category_id) BEGIN SELECT RAISE(ABORT,'Invalid expense category'); END;
CREATE TRIGGER expense_job_insert_check BEFORE INSERT ON expenses WHEN NEW.job_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jobs WHERE id=NEW.job_id) BEGIN SELECT RAISE(ABORT,'Invalid order reference'); END;
CREATE TRIGGER expense_job_update_check BEFORE UPDATE OF job_id ON expenses WHEN NEW.job_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM jobs WHERE id=NEW.job_id) BEGIN SELECT RAISE(ABORT,'Invalid order reference'); END;
CREATE TRIGGER expense_category_delete_guard BEFORE DELETE ON expense_categories WHEN EXISTS(SELECT 1 FROM expenses WHERE category_id=OLD.id) BEGIN SELECT RAISE(ABORT,'Category is used by expenses'); END;
PRAGMA user_version = 16;
COMMIT;";

// Notes which rows change, so the screen reloads only those.
const TRACK: &str = "
CREATE TEMP TABLE changed(tbl TEXT, id INTEGER);
CREATE TEMP TRIGGER track_customers_INSERT AFTER INSERT ON main.customers BEGIN INSERT INTO changed VALUES('customers',NEW.id); END;
CREATE TEMP TRIGGER track_customers_UPDATE AFTER UPDATE ON main.customers BEGIN INSERT INTO changed VALUES('customers',NEW.id); END;
CREATE TEMP TRIGGER track_customers_DELETE AFTER DELETE ON main.customers BEGIN INSERT INTO changed VALUES('customers',OLD.id); END;
CREATE TEMP TRIGGER track_jobs_INSERT AFTER INSERT ON main.jobs BEGIN INSERT INTO changed VALUES('jobs',NEW.id); END;
CREATE TEMP TRIGGER track_jobs_UPDATE AFTER UPDATE ON main.jobs BEGIN INSERT INTO changed VALUES('jobs',NEW.id); END;
CREATE TEMP TRIGGER track_jobs_DELETE AFTER DELETE ON main.jobs BEGIN INSERT INTO changed VALUES('jobs',OLD.id); END;
CREATE TEMP TRIGGER track_invoices_INSERT AFTER INSERT ON main.invoices BEGIN INSERT INTO changed VALUES('invoices',NEW.id); INSERT INTO changed VALUES('jobs',NEW.job_id); END;
CREATE TEMP TRIGGER track_invoices_UPDATE AFTER UPDATE ON main.invoices BEGIN INSERT INTO changed VALUES('invoices',NEW.id); INSERT INTO changed VALUES('jobs',NEW.job_id); END;
CREATE TEMP TRIGGER track_invoices_DELETE AFTER DELETE ON main.invoices BEGIN INSERT INTO changed VALUES('invoices',OLD.id); INSERT INTO changed VALUES('jobs',OLD.job_id); END;
CREATE TEMP TRIGGER track_staff_UPDATE AFTER UPDATE ON main.technicians BEGIN INSERT INTO changed SELECT 'jobs',id FROM jobs WHERE technician_id=OLD.id; END;
CREATE TEMP TRIGGER track_staff_DELETE AFTER DELETE ON main.technicians BEGIN INSERT INTO changed SELECT 'jobs',id FROM jobs WHERE technician_id=OLD.id; END;
CREATE TEMP TRIGGER track_expenses_INSERT AFTER INSERT ON main.expenses BEGIN INSERT INTO changed VALUES('expenses',NEW.id); END;
CREATE TEMP TRIGGER track_expenses_UPDATE AFTER UPDATE ON main.expenses BEGIN INSERT INTO changed VALUES('expenses',NEW.id); END;
CREATE TEMP TRIGGER track_expenses_DELETE AFTER DELETE ON main.expenses BEGIN INSERT INTO changed VALUES('expenses',OLD.id); END;
CREATE TEMP TRIGGER track_expense_categories_INSERT AFTER INSERT ON main.expense_categories BEGIN INSERT INTO changed VALUES('expense_categories',NEW.id); END;
CREATE TEMP TRIGGER track_expense_categories_UPDATE AFTER UPDATE ON main.expense_categories BEGIN INSERT INTO changed VALUES('expense_categories',NEW.id); END;
CREATE TEMP TRIGGER track_expense_categories_DELETE AFTER DELETE ON main.expense_categories BEGIN INSERT INTO changed VALUES('expense_categories',OLD.id); END;
CREATE TEMP TRIGGER track_payments_INSERT AFTER INSERT ON main.payments BEGIN INSERT INTO changed VALUES('payments',NEW.id); END;
CREATE TEMP TRIGGER track_payments_UPDATE AFTER UPDATE ON main.payments BEGIN INSERT INTO changed VALUES('payments',NEW.id); END;
CREATE TEMP TRIGGER track_payments_DELETE AFTER DELETE ON main.payments BEGIN INSERT INTO changed VALUES('payments',OLD.id); END;
";

fn version(c: &Connection) -> R<i64> { c.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(s) }

fn migrate(c: &Connection) -> R<()> {
    if version(c)? > LATEST { return Err("This data is from a newer version of OfficeDesk.".into()); }
    if version(c)? == 0 { c.execute_batch(SCHEMA).map_err(s)?; }
    if version(c)? == 1 { c.execute_batch(V2).map_err(s)?; }
    if version(c)? == 2 { c.execute_batch(V3).map_err(s)?; }
    if version(c)? == 3 { c.execute_batch(V4).map_err(s)?; }
    if version(c)? == 4 { c.execute_batch(V5).map_err(s)?; }
    if version(c)? == 5 { c.execute_batch(V6).map_err(s)?; }
    if version(c)? == 6 { c.execute_batch(V7).map_err(s)?; }
    if version(c)? == 7 { c.execute_batch(V8).map_err(s)?; }
    if version(c)? == 8 { c.execute_batch(V9).map_err(s)?; }
    if version(c)? == 9 { c.execute_batch(V10).map_err(s)?; }
    if version(c)? == 10 { c.execute_batch(V11).map_err(s)?; }
    if version(c)? == 11 { c.execute_batch(V12).map_err(s)?; }
    if version(c)? == 12 { c.execute_batch(V13).map_err(s)?; }
    if version(c)? == 13 { c.execute_batch(V14).map_err(s)?; }
    if version(c)? == 14 { c.execute_batch(V15).map_err(s)?; }
    if version(c)? == 15 { c.execute_batch(V16).map_err(s)?; }
    Ok(())
}

#[tauri::command(async)]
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

// Each folder holds one copy per name. It is written beside the old one and then swapped in.
fn save_copy(conn: &Connection, dir: &Path, name: &str) -> R<()> {
    fs::create_dir_all(dir).map_err(s)?;
    let temp = dir.join(format!("{name}.tmp"));
    let _ = fs::remove_file(&temp);
    conn.execute("VACUUM INTO ?1", [temp.to_string_lossy()]).map_err(s)?;
    fs::rename(&temp, dir.join(format!("{name}.db"))).map_err(s)
}

fn validate(path: &str) -> R<()> {
    let c = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(s)?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(s)?;
    let v = version(&c)?;
    if v >= 2 {
        for sql in ["SELECT checklist FROM services", "SELECT job_id FROM invoices", "SELECT id,date,customer,items FROM jobs"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 3 {
        for sql in ["SELECT website,tax_id,owner_name,tax_name,currency,locale,payment_instructions,terms,logo_data,signature_data FROM business",
            "SELECT due_date,payment_terms,tax_name,tax_rate,discount,extra_charge,extra_charge_label,currency,locale,payment_instructions,terms,show_signature FROM invoices"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 4 {
        for sql in ["SELECT address,email,phone FROM business", "SELECT company FROM customers"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 8 {
        for sql in ["SELECT pricing,unit FROM services", "SELECT service_id,name,price FROM service_addons"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 7 {
        for sql in ["SELECT customer_id,text,date,due,done FROM notes", "SELECT date,label,amount FROM expenses"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 6 {
        for sql in ["SELECT voided_at,customer_id FROM invoices", "SELECT customer_id FROM jobs", "SELECT invoice_id,amount,date FROM payments"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    if v >= 11 {
        c.prepare("SELECT photo_data FROM technicians").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if v >= 12 {
        c.prepare("SELECT order_number FROM jobs").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        c.prepare("SELECT invoice_number FROM invoices").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if v >= 13 {
        c.prepare("SELECT kind,date_key,last_number FROM document_sequences").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if v >= 15 {
        c.prepare("SELECT title,expense_date,category_id,payment_method,vendor,description,job_id,receipt_path FROM expenses").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        c.prepare("SELECT name,description,is_default,is_active FROM expense_categories").map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if v >= 5 {
        for sql in ["SELECT description,materials FROM services", "SELECT status,scheduled_at,assigned_technician,actual_started_at,completed_at,work_performed,observations,materials_used,additional_work,recommendations,show_owner_signature,technician_signature,customer_signature,customer_signature_name,customer_signed_at,customer_approved FROM jobs", "SELECT job_id,label,image_data FROM job_photos"] {
            c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
        }
    }
    for sql in ["SELECT name,contact,tax_rate FROM business", "SELECT id,name,phone,email,address FROM customers",
        "SELECT id,name,price FROM services", "SELECT id,date,customer,items,tax,total,paid FROM invoices"] {
        c.prepare(sql).map_err(|_| "This file is not an OfficeDesk backup.".to_string())?;
    }
    if check != "ok" || !(1..=LATEST).contains(&v) { return Err("This backup is damaged or from another version.".into()); }
    Ok(())
}

#[tauri::command(async)]
fn backup(db: State<Db>, dir: String) -> R<()> {
    let dir = Path::new(&dir);
    save_copy(&*db.conn.lock().map_err(s)?, dir, "officedesk-backup")?;
    let receipts = db.dir.join("receipts");
    let backup_receipts = dir.join("officedesk-backup_receipts");
    let _ = fs::remove_dir_all(&backup_receipts);
    if receipts.exists() {
        copy_dir(&receipts, &backup_receipts).map_err(s)?;
    }
    Ok(())
}

#[tauri::command(async)]
fn restore(db: State<Db>, path: String) -> R<()> {
    // Work from a copy, because the chosen file may be the backup that is about to be replaced.
    let source = db.dir.join("restore.tmp");
    fs::copy(&path, &source).map_err(s)?;
    validate(&source.to_string_lossy())?;
    let mut conn = db.conn.lock().map_err(s)?;
    save_copy(&conn, &db.dir.join("backups"), "backup")?;
    conn.restore(DatabaseName::Main, &source, None::<fn(rusqlite::backup::Progress)>).map_err(s)?;
    let receipt_source = Path::new(&path).with_extension("").with_file_name(
        format!("{}_receipts", Path::new(&path).file_stem().and_then(|n| n.to_str()).unwrap_or("officedesk-backup"))
    );
    let receipt_target = db.dir.join("receipts");
    let _ = fs::remove_dir_all(&receipt_target);
    if receipt_source.exists() {
        copy_dir(&receipt_source, &receipt_target).map_err(s)?;
    }
    let _ = fs::remove_file(&source);
    migrate(&conn)
}

#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> R<()> { window.print().map_err(s) }

fn tables(conn: &Connection) -> R<Map<String, Value>> {
    let mut tables = Map::new();
    {
        for table in ["customers", "services", "jobs", "invoices", "payments", "notes", "expenses", "expense_categories", "service_addons"] {
            let mut st = conn.prepare(&format!("SELECT * FROM {table}")).map_err(s)?;
            // Signatures and images are left out.
            let cols: Vec<(usize, String)> = st.column_names().iter().enumerate()
                .filter(|(_, n)| !n.contains("signature") && !n.ends_with("_data"))
                .map(|(i, n)| (i, n.to_string())).collect();
            let header: Vec<Value> = cols.iter().map(|c| Value::from(c.1.clone())).collect();
            let mut out: Vec<Value> = vec![header.into()];
            let mut rows = st.query([]).map_err(s)?;
            while let Some(row) = rows.next().map_err(s)? {
                let mut line: Vec<Value> = Vec::new();
                for (i, n) in &cols {
                    let money = ["price", "total", "paid", "tax", "discount", "extra_charge", "amount"].contains(&n.as_str());
                    line.push(match row.get_ref(*i).map_err(s)? {
                        ValueRef::Integer(x) if money => Value::from(x as f64 / 100.0),
                        ValueRef::Integer(x) => x.into(),
                        ValueRef::Real(x) => x.into(),
                        // A sheet cell holds at most 50,000 characters.
                        ValueRef::Text(t) => String::from_utf8_lossy(t).chars().take(49000).collect::<String>().into(),
                        _ => "".into(),
                    });
                }
                out.push(line.into());
            }
            tables.insert(table.into(), out.into());
        }
    }
    Ok(tables)
}

#[tauri::command(async)]
fn export_csv(db: State<Db>, dir: String) -> R<()> {
    let conn = db.conn.lock().map_err(s)?;
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%d-%H%M%S','now','localtime')", [], |r| r.get(0)).map_err(s)?;
    let folder = Path::new(&dir).join(format!("officedesk-export-{stamp}"));
    fs::create_dir_all(&folder).map_err(s)?;
    for (name, rows) in tables(&conn)? {
        let mut text = String::from("\u{feff}");
        for row in rows.as_array().into_iter().flatten() {
            let cells: Vec<String> = row.as_array().into_iter().flatten().map(|v| {
                let mut x = v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string());
                if v.is_string() && x.starts_with(['=', '+', '-', '@']) { x.insert(0, '\''); }
                format!("\"{}\"", x.replace('"', "\"\""))
            }).collect();
            text.push_str(&cells.join(","));
            text.push_str("\r\n");
        }
        fs::write(folder.join(format!("{name}.csv")), text).map_err(s)?;
    }
    Ok(())
}

#[tauri::command(async)]
fn export_expenses_csv(db: State<Db>, dir: String, from: String, to: String) -> R<()> {
    let conn = db.conn.lock().map_err(s)?;
    let mut stmt = conn.prepare(
        "SELECT e.id,e.title,e.amount/100.0 AS amount,e.expense_date,c.name AS category,
                e.payment_method,e.vendor,e.description,e.job_id,e.receipt_path,e.created_at
         FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
         WHERE e.expense_date>=?1 AND e.expense_date<=?2
         ORDER BY e.expense_date DESC,e.id DESC",
    ).map_err(s)?;
    let mut rows = stmt.query([from, to]).map_err(s)?;
    let mut text = "\u{feff}ID,Title,Amount,Expense Date,Category,Payment Method,Vendor,Description,Order ID,Receipt Path,Created At\r\n".to_string();
    while let Some(row) = rows.next().map_err(s)? {
        let values = [
            row.get::<_, i64>(0).unwrap_or(0).to_string(),
            row.get::<_, String>(1).unwrap_or_default(),
            format!("{:.2}", row.get::<_, f64>(2).unwrap_or(0.0)),
            row.get::<_, String>(3).unwrap_or_default(),
            row.get::<_, String>(4).unwrap_or_default(),
            row.get::<_, String>(5).unwrap_or_default(),
            row.get::<_, String>(6).unwrap_or_default(),
            row.get::<_, String>(7).unwrap_or_default(),
            row.get::<_, Option<i64>>(8).unwrap_or(None).map(|v| v.to_string()).unwrap_or_default(),
            row.get::<_, String>(9).unwrap_or_default(),
            row.get::<_, String>(10).unwrap_or_default(),
        ];
        text.push_str(&values.iter().map(|value| format!("\"{}\"", value.replace('"', "\"\""))).collect::<Vec<_>>().join(","));
        text.push_str("\r\n");
    }
    let stamp: String = conn.query_row("SELECT strftime('%Y%m%d-%H%M%S','now','localtime')", [], |r| r.get(0)).map_err(s)?;
    let folder = Path::new(&dir).join(format!("officedesk-expenses-{stamp}"));
    fs::create_dir_all(&folder).map_err(s)?;
    fs::write(folder.join("expenses.csv"), text).map_err(s)?;
    Ok(())
}

// Removes the dated copies made by earlier versions.
fn prune(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for path in entries.flatten().map(|e| e.path()) {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.ends_with(".db") && (name.starts_with("auto-") || name.starts_with("before-")) { let _ = fs::remove_file(&path); }
    }
}

#[tauri::command(async)]
fn sheets_sync(db: State<Db>, url: String, key: String) -> R<()> {
    if !url.starts_with("https://script.google.com/macros/s/") {
        return Err("Paste the web app URL from Google Apps Script.".into());
    }
    let tables = tables(&*db.conn.lock().map_err(s)?)?;
    let body = serde_json::json!({ "key": key, "tables": tables }).to_string();
    let reply = ureq::post(&url)
        .timeout(std::time::Duration::from_secs(60))
        .set("Content-Type", "text/plain")
        .send_string(&body).map_err(s)?
        .into_string().map_err(s)?;
    if reply.trim() != "ok" {
        return Err("Google did not accept the data. Check the script and set access to Anyone.".into());
    }
    Ok(())
}

#[tauri::command]
fn safety_copy(db: State<Db>) -> R<()> {
    let dir = db.dir.join("backups");
    save_copy(&*db.conn.lock().map_err(s)?, &dir, "backup")?;
    let backup_receipts = dir.join("backup_receipts");
    let _ = fs::remove_dir_all(&backup_receipts);
    let receipts = db.dir.join("receipts");
    if receipts.exists() { copy_dir(&receipts, &backup_receipts).map_err(s)?; }
    Ok(())
}

#[tauri::command]
fn save_pdf(app: tauri::AppHandle, name: String, data: Vec<u8>) -> R<()> {
    // Keep only a plain file name, so nothing can be written outside the folder.
    let name = Path::new(&name).file_name().and_then(|n| n.to_str()).filter(|n| n.ends_with(".pdf")).ok_or("Invalid file name.")?.to_string();
    let folder = app.path().document_dir().map_err(s)?.join("OfficeDesk");
    fs::create_dir_all(&folder).map_err(s)?;
    fs::write(folder.join(name), data).map_err(s)?;
    let opener = if cfg!(target_os = "windows") { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    // The PDF is saved even if the folder cannot be opened.
    let _ = std::process::Command::new(opener).arg(&folder).spawn();
    Ok(())
}

// Writes every table to its own worksheet. A temporary file is renamed over the old one,
// so a failed save never leaves a half-written workbook behind.
fn write_xlsx(conn: &Connection, path: &Path) -> R<()> {
    let mut book = rust_xlsxwriter::Workbook::new();
    let bold = rust_xlsxwriter::Format::new().set_bold();
    for (name, rows) in tables(conn)? {
        let sheet = book.add_worksheet();
        sheet.set_name(&name).map_err(s)?;
        for (r, row) in rows.as_array().into_iter().flatten().enumerate() {
            for (c, value) in row.as_array().into_iter().flatten().enumerate() {
                let (r, c) = (r as u32, c as u16);
                if r == 0 {
                    sheet.write_string_with_format(r, c, value.as_str().unwrap_or(""), &bold).map_err(s)?;
                } else if let Some(number) = value.as_f64() {
                    sheet.write_number(r, c, number).map_err(s)?;
                } else {
                    // Written as text, never as a formula. Excel allows 32,767 characters in a cell.
                    let text: String = value.as_str().unwrap_or("").chars().take(32000).collect();
                    sheet.write_string(r, c, &text).map_err(s)?;
                }
            }
        }
        sheet.set_column_range_width(0, 15, 18).map_err(s)?;
    }
    let temp = path.with_extension("xlsx.tmp");
    book.save(&temp).map_err(s)?;
    fs::rename(&temp, path).map_err(|_| {
        let _ = fs::remove_file(&temp);
        "Could not replace the file. If it is open in Excel, close it; it will be saved on the next change.".to_string()
    })
}

#[tauri::command(async)]
fn excel_sync(db: State<Db>, path: String) -> R<()> {
    let path = PathBuf::from(path);
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("xlsx")) {
        return Err("Choose a file ending in .xlsx.".into());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(s)?;
    }
    write_xlsx(&*db.conn.lock().map_err(s)?, &path)
}

#[tauri::command(async)]
fn default_excel_path(app: tauri::AppHandle) -> R<String> {
    let folder = app.path().document_dir().map_err(s)?.join("OfficeDesk");
    fs::create_dir_all(&folder).map_err(s)?;
    Ok(folder.join("OfficeDesk.xlsx").to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn open_officedesk_folder(app: tauri::AppHandle) -> R<()> {
    let folder = app.path().document_dir().map_err(s)?.join("OfficeDesk");
    fs::create_dir_all(&folder).map_err(s)?;
    let opener = if cfg!(target_os = "windows") { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&folder).spawn().map_err(s)?;
    Ok(())
}

fn copy_dir(source: &Path, target: &Path) -> std::io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let target_path = target.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target_path)?;
        } else {
            fs::copy(entry.path(), target_path)?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
fn save_receipt(db: State<Db>, source: String) -> R<String> {
    let source = PathBuf::from(source);
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !["pdf","png","jpg","jpeg"].contains(&ext.as_str()) {
        return Err("Receipt must be PDF, PNG, or JPEG.".into());
    }
    let metadata = fs::metadata(&source).map_err(s)?;
    if metadata.len() > 10 * 1024 * 1024 {
        return Err("Receipt must be 10 MB or smaller.".into());
    }
    let receipts = db.dir.join("receipts");
    fs::create_dir_all(&receipts).map_err(s)?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(s)?.as_millis();
    let name = source.file_name().and_then(|n| n.to_str()).unwrap_or("receipt").replace(|ch: char| !ch.is_ascii_alphanumeric() && ch != '.' && ch != '-' && ch != '_', "_");
    let file_name = format!("{stamp}-{name}");
    fs::copy(&source, receipts.join(&file_name)).map_err(s)?;
    Ok(format!("receipts/{file_name}"))
}

#[tauri::command(async)]
fn open_receipt(db: State<Db>, relative_path: String) -> R<()> {
    let relative = relative_path.replace('\\', "/");
    if !relative.starts_with("receipts/") || relative.contains("../") {
        return Err("Invalid receipt path.".into());
    }
    let path = db.dir.join(relative);
    if !path.is_file() {
        return Err("Receipt file is missing.".into());
    }
    let opener = if cfg!(target_os = "windows") { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&path).spawn().map_err(s)?;
    Ok(())
}

fn license_path(app: &tauri::AppHandle) -> R<PathBuf> {
    let dir = app.path().app_data_dir().map_err(s)?;
    fs::create_dir_all(&dir).map_err(s)?;
    Ok(dir.join("license.json"))
}

#[tauri::command]
fn license_status(app: tauri::AppHandle) -> R<Value> {
    let path = license_path(&app)?;
    if !path.exists() {
        return Ok(serde_json::json!({ "active": false }));
    }
    let text = fs::read_to_string(&path).map_err(s)?;
    let mut v: Value = serde_json::from_str(&text).unwrap_or_else(|_| serde_json::json!({}));
    if !v.get("key").and_then(|k| k.as_str()).is_some_and(|k| !k.trim().is_empty()) {
        return Ok(serde_json::json!({ "active": false }));
    }
    if let Some(obj) = v.as_object_mut() {
        obj.insert("active".into(), Value::Bool(true));
    }
    Ok(v)
}

#[tauri::command]
fn activate_license(app: tauri::AppHandle, key: String, name: String) -> R<Value> {
    let key = key.trim().to_string();
    let name = name.trim().to_string();
    if key.len() < 8 {
        return Err("Enter a valid license key.".into());
    }
    if name.is_empty() {
        return Err("Enter the licensed business or person name.".into());
    }
    let payload = serde_json::json!({
        "active": true,
        "key": key,
        "name": name,
        "activated_at": chrono_like_now(),
    });
    let path = license_path(&app)?;
    fs::write(&path, serde_json::to_string_pretty(&payload).map_err(s)?).map_err(s)?;
    Ok(payload)
}

fn chrono_like_now() -> String {
    // Avoid adding a time crate dependency; use a simple UTC-ish local timestamp from system time.
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    // Format as ISO-like UTC without external deps.
    let days = (secs / 86400) as i64;
    let time_of_day = secs % 86400;
    let h = time_of_day / 3600;
    let m = (time_of_day % 3600) / 60;
    let s = time_of_day % 60;
    // Civil date from days since 1970-01-01 (algorithm from Howard Hinnant)
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if mo <= 2 { 1 } else { 0 };
    format!("{year:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            let file = dir.join("officedesk.db");
            let existed = file.exists();
            let conn = Connection::open(&file)?;
            if existed { save_copy(&conn, &dir.join("backups"), "backup")?; prune(&dir.join("backups")); }
            migrate(&conn)?;
            conn.execute_batch(TRACK)?;
            app.manage(Db { conn: Mutex::new(conn), dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![query, backup, restore, print_page, sheets_sync, export_csv, export_expenses_csv, excel_sync, default_excel_path, open_officedesk_folder, save_receipt, open_receipt, safety_copy, save_pdf, license_status, activate_license])
        .run(tauri::generate_context!())
        .expect("OfficeDesk could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn count(c: &Connection, sql: &str) -> i64 { c.query_row(sql, [], |r| r.get(0)).unwrap() }

    #[test]
    fn upgrades_old_data_without_losing_it() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c.execute_batch("INSERT INTO customers(name) VALUES('Ann'); INSERT INTO services(name,price) VALUES('Wash',500);").unwrap();
        migrate(&c).unwrap();
        migrate(&c).unwrap(); // a second launch must also work
        assert_eq!(version(&c).unwrap(), LATEST);
        assert_eq!(count(&c, "SELECT COUNT(*) FROM customers"), 1);
        assert_eq!(count(&c, "SELECT price FROM services"), 500);
    }

    #[test]
    fn a_job_does_not_auto_create_invoice() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("UPDATE business SET tax_rate=10; INSERT INTO jobs(customer,items) VALUES('Ann','[{\"qty\":8,\"price\":500}]');").unwrap();
        assert_eq!(count(&c, "SELECT COUNT(*) FROM invoices"), 0);
        c.execute_batch("INSERT INTO invoices(job_id,customer,items,tax,total) VALUES(1,'Ann','[]',0,0);").unwrap();
        c.execute_batch("UPDATE jobs SET status='Cancelled'").unwrap();
        assert_eq!(count(&c, "SELECT COUNT(*) FROM invoices"), 1);
    }

    #[test]
    fn excel_file_is_written_and_replaced() {
        let path = std::env::temp_dir().join("officedesk-test.xlsx");
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        write_xlsx(&c, &path).unwrap();
        c.execute_batch("INSERT INTO customers(name,phone) VALUES('=Ann','+1555')").unwrap();
        write_xlsx(&c, &path).unwrap();
        assert!(fs::metadata(&path).unwrap().len() > 0);
    }

    #[test]
    fn document_numbers_are_generated_separately() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("INSERT INTO jobs(customer,items,date) VALUES('A','[]','2027-01-02'); INSERT INTO jobs(customer,items,date) VALUES('B','[]','2027-01-02');").unwrap();
        c.execute_batch("INSERT INTO invoices(customer,items,tax,total,date) VALUES('A','[]',0,0,'2027-01-02'); INSERT INTO invoices(customer,items,tax,total,date) VALUES('B','[]',0,0,'2027-01-02');").unwrap();
        let first_order: String = c.query_row("SELECT order_number FROM jobs ORDER BY id LIMIT 1", [], |r| r.get(0)).unwrap();
        let first_invoice: String = c.query_row("SELECT invoice_number FROM invoices ORDER BY id LIMIT 1", [], |r| r.get(0)).unwrap();
        assert!(first_order.starts_with("ORD-20270102-"));
        assert!(first_invoice.starts_with("INV-20270102-"));
        c.execute_batch("DELETE FROM jobs WHERE id=(SELECT MAX(id) FROM jobs); INSERT INTO jobs(customer,items,date) VALUES('C','[]','2027-01-02');").unwrap();
        let latest_order: String = c.query_row("SELECT order_number FROM jobs ORDER BY id DESC LIMIT 1", [], |r| r.get(0)).unwrap();
        assert_eq!(latest_order, "ORD-20270102-0003");
    }

    #[test]
    fn numbering_sequences_are_repaired_for_v13_data() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c.execute_batch(V2).unwrap();
        c.execute_batch(V3).unwrap();
        c.execute_batch(V4).unwrap();
        c.execute_batch(V5).unwrap();
        c.execute_batch(V6).unwrap();
        c.execute_batch(V7).unwrap();
        c.execute_batch(V8).unwrap();
        c.execute_batch(V9).unwrap();
        c.execute_batch(V10).unwrap();
        c.execute_batch(V11).unwrap();
        c.execute_batch(V12).unwrap();
        c.execute_batch(V13).unwrap();
        c.execute_batch(V14).unwrap();
        c.execute_batch("PRAGMA user_version=13; DROP TABLE IF EXISTS document_sequences; DROP TRIGGER IF EXISTS job_number; DROP TRIGGER IF EXISTS invoice_number; INSERT INTO jobs(customer,items,date,order_number) VALUES('A','[]','2027-01-02','ORD-20270102-0001');").unwrap();
        migrate(&c).unwrap();
        assert_eq!(version(&c).unwrap(), LATEST);
        assert_eq!(count(&c, "SELECT COUNT(*) FROM document_sequences"), 1);
    }

    #[test]
    fn expense_migration_backfills_legacy_rows_and_defaults() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c.execute_batch(V2).unwrap();
        c.execute_batch(V3).unwrap();
        c.execute_batch(V4).unwrap();
        c.execute_batch(V5).unwrap();
        c.execute_batch(V6).unwrap();
        c.execute_batch(V7).unwrap();
        c.execute_batch("INSERT INTO expenses(date,label,amount) VALUES('2027-01-10','Fuel',1250);").unwrap();
        migrate(&c).unwrap();
        assert_eq!(count(&c, "SELECT COUNT(*) FROM expense_categories"), 11);
        assert_eq!(count(&c, "SELECT title='Fuel' AND expense_date='2027-01-10' AND amount=1250 AND category_id=11 FROM expenses"), 1);
    }

    #[test]
    fn expense_calculations_and_category_totals_are_consistent() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("INSERT INTO expenses(date,label,title,amount,expense_date,category_id,payment_method) VALUES('2027-01-05','Fuel','Fuel',1000,'2027-01-05',4,'Cash'),('2027-01-10','Rent','Rent',5000,'2027-01-10',1,'Bank transfer'),('2027-02-05','Supplies','Supplies',2500,'2027-02-05',6,'Cash');").unwrap();
        assert_eq!(count(&c, "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date>= '2027-01-01' AND expense_date<= '2027-01-31'"), 6000);
        assert_eq!(count(&c, "SELECT COUNT(*) FROM expenses WHERE job_id IS NULL"), 3);
        assert_eq!(count(&c, "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE category_id=4"), 1000);
    }

    #[test]
    fn expense_job_reference_and_archived_category_are_valid() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch("INSERT INTO jobs(customer,items) VALUES('Ann','[]'); UPDATE expense_categories SET is_active=0 WHERE id=1; INSERT INTO expenses(date,label,title,amount,expense_date,category_id,job_id) VALUES('2027-01-10','Rent','Rent',3000,'2027-01-10',1,1);").unwrap();
        assert_eq!(count(&c, "SELECT COUNT(*) FROM expenses WHERE job_id=1"), 1);
        assert_eq!(count(&c, "SELECT COUNT(*) FROM expense_categories WHERE id=1 AND is_active=0"), 1);
    }

    #[test]
    fn expense_rejects_invalid_category_and_job_references() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        assert!(c.execute_batch("INSERT INTO expenses(date,label,title,amount,expense_date,category_id) VALUES('2027-01-10','Bad','Bad',1000,'2027-01-10',999);").is_err());
        assert!(c.execute_batch("INSERT INTO expenses(date,label,title,amount,expense_date,category_id,job_id) VALUES('2027-01-10','Bad','Bad',1000,'2027-01-10',11,999);").is_err());
        assert!(c.execute_batch("DELETE FROM expense_categories WHERE id=11").is_ok());
    }

    #[test]
    fn changed_rows_are_noted() {
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        c.execute_batch(TRACK).unwrap();
        c.execute_batch("INSERT INTO jobs(customer,items) VALUES('Ann','[]')").unwrap();
        assert!(count(&c, "SELECT COUNT(*) FROM temp.changed WHERE tbl='jobs'") > 0);
        c.execute_batch("INSERT INTO invoices(customer,items,tax,total) VALUES('Ann','[]',0,0)").unwrap();
        assert!(count(&c, "SELECT COUNT(*) FROM temp.changed WHERE tbl='invoices'") > 0);
    }

    #[test]
    fn backups_are_valid_and_other_files_are_refused() {
        let dir = std::env::temp_dir().join(format!("officedesk-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let c = Connection::open_in_memory().unwrap();
        migrate(&c).unwrap();
        save_copy(&c, &dir, "test").unwrap();
        let backup = fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
        assert_eq!(validate(backup.to_str().unwrap()), Ok(()));
        let other = dir.join("notes.txt");
        fs::write(&other, "not a database").unwrap();
        assert!(validate(other.to_str().unwrap()).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
