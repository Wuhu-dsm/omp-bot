use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::ptr::{self, NonNull};
use libloading::{Library, Symbol};
use thiserror::Error;

pub const SQLITE_OK: c_int = 0;
pub const SQLITE_ROW: c_int = 100;
pub const SQLITE_DONE: c_int = 101;
pub const SQLITE_OPEN_READONLY: c_int = 0x0000_0001;
pub const SQLITE_OPEN_READWRITE: c_int = 0x0000_0002;
pub const SQLITE_OPEN_CREATE: c_int = 0x0000_0004;

#[repr(C)]
pub struct sqlite3 {
    _private: [u8; 0],
}

#[repr(C)]
pub struct sqlite3_stmt {
    _private: [u8; 0],
}

type SqliteOpenV2 = unsafe extern "C" fn(
    filename: *const c_char,
    pp_db: *mut *mut sqlite3,
    flags: c_int,
    z_vfs: *const c_char,
) -> c_int;
type SqliteCloseV2 = unsafe extern "C" fn(db: *mut sqlite3) -> c_int;
type SqliteExec = unsafe extern "C" fn(
    db: *mut sqlite3,
    sql: *const c_char,
    callback: *const c_void,
    arg: *mut c_void,
    errmsg: *mut *mut c_char,
) -> c_int;
type SqlitePrepareV2 = unsafe extern "C" fn(
    db: *mut sqlite3,
    z_sql: *const c_char,
    n_byte: c_int,
    pp_stmt: *mut *mut sqlite3_stmt,
    pz_tail: *mut *const c_char,
) -> c_int;
type SqliteStep = unsafe extern "C" fn(stmt: *mut sqlite3_stmt) -> c_int;
type SqliteReset = unsafe extern "C" fn(stmt: *mut sqlite3_stmt) -> c_int;
type SqliteClearBindings = unsafe extern "C" fn(stmt: *mut sqlite3_stmt) -> c_int;
type SqliteFinalize = unsafe extern "C" fn(stmt: *mut sqlite3_stmt) -> c_int;
type SqliteBindText = unsafe extern "C" fn(
    stmt: *mut sqlite3_stmt,
    col: c_int,
    val: *const c_char,
    n_bytes: c_int,
    destructor: isize,
) -> c_int;
type SqliteBindInt64 =
    unsafe extern "C" fn(stmt: *mut sqlite3_stmt, col: c_int, val: i64) -> c_int;
type SqliteBindNull = unsafe extern "C" fn(stmt: *mut sqlite3_stmt, col: c_int) -> c_int;
type SqliteColumnText =
    unsafe extern "C" fn(stmt: *mut sqlite3_stmt, col: c_int) -> *const u8;
type SqliteColumnBytes = unsafe extern "C" fn(stmt: *mut sqlite3_stmt, col: c_int) -> c_int;
type SqliteColumnInt64 = unsafe extern "C" fn(stmt: *mut sqlite3_stmt, col: c_int) -> i64;
type SqliteErrmsg = unsafe extern "C" fn(db: *mut sqlite3) -> *const c_char;
type SqliteFree = unsafe extern "C" fn(ptr: *mut c_void);
type SqliteBusyTimeout = unsafe extern "C" fn(db: *mut sqlite3, ms: c_int) -> c_int;
type SqliteLibversion = unsafe extern "C" fn() -> *const c_char;

const SQLITE_TRANSIENT: isize = -1;

#[derive(Debug, Error)]
pub enum SqliteError {
    #[error("failed to load winsqlite3.dll: {0}")]
    LoadLibrary(String),
    #[error("missing winsqlite3 symbol {symbol}: {reason}")]
    MissingSymbol { symbol: &'static str, reason: String },
    #[error("interior NUL byte in SQL or path string")]
    InteriorNul,
    #[error("sqlite error ({code}): {message}")]
    Sqlite { code: c_int, message: String },
}

pub(crate) struct WinSqliteApi {
    _lib: Library,
    open_v2: SqliteOpenV2,
    close_v2: SqliteCloseV2,
    exec: SqliteExec,
    prepare_v2: SqlitePrepareV2,
    step: SqliteStep,
    reset: SqliteReset,
    clear_bindings: SqliteClearBindings,
    finalize: SqliteFinalize,
    bind_text: SqliteBindText,
    bind_int64: SqliteBindInt64,
    bind_null: SqliteBindNull,
    column_text: SqliteColumnText,
    column_bytes: SqliteColumnBytes,
    column_int64: SqliteColumnInt64,
    errmsg: SqliteErrmsg,
    free: SqliteFree,
    busy_timeout: SqliteBusyTimeout,
    libversion: SqliteLibversion,
}

unsafe fn load_sym<T: Copy>(lib: &Library, name: &'static [u8], label: &'static str) -> Result<T, SqliteError> {
    let sym: Symbol<'_, T> = unsafe { lib.get(name) }.map_err(|e| SqliteError::MissingSymbol {
        symbol: label,
        reason: e.to_string(),
    })?;
    Ok(*sym)
}

impl WinSqliteApi {
    pub fn load_default() -> Result<Self, SqliteError> {
        let candidates = [
            r"C:\Windows\System32\winsqlite3.dll",
            "winsqlite3.dll",
        ];
        let mut last_err = None;
        let mut loaded = None;
        for path in candidates {
            match unsafe { Library::new(path) } {
                Ok(lib) => {
                    loaded = Some(lib);
                    break;
                }
                Err(e) => last_err = Some(e.to_string()),
            }
        }
        let lib = loaded.ok_or_else(|| {
            SqliteError::LoadLibrary(last_err.unwrap_or_else(|| "unknown error".into()))
        })?;

        unsafe {
            Ok(Self {
                open_v2: load_sym(&lib, b"sqlite3_open_v2\0", "sqlite3_open_v2")?,
                close_v2: load_sym(&lib, b"sqlite3_close_v2\0", "sqlite3_close_v2")?,
                exec: load_sym(&lib, b"sqlite3_exec\0", "sqlite3_exec")?,
                prepare_v2: load_sym(&lib, b"sqlite3_prepare_v2\0", "sqlite3_prepare_v2")?,
                step: load_sym(&lib, b"sqlite3_step\0", "sqlite3_step")?,
                reset: load_sym(&lib, b"sqlite3_reset\0", "sqlite3_reset")?,
                clear_bindings: load_sym(&lib, b"sqlite3_clear_bindings\0", "sqlite3_clear_bindings")?,
                finalize: load_sym(&lib, b"sqlite3_finalize\0", "sqlite3_finalize")?,
                bind_text: load_sym(&lib, b"sqlite3_bind_text\0", "sqlite3_bind_text")?,
                bind_int64: load_sym(&lib, b"sqlite3_bind_int64\0", "sqlite3_bind_int64")?,
                bind_null: load_sym(&lib, b"sqlite3_bind_null\0", "sqlite3_bind_null")?,
                column_text: load_sym(&lib, b"sqlite3_column_text\0", "sqlite3_column_text")?,
                column_bytes: load_sym(&lib, b"sqlite3_column_bytes\0", "sqlite3_column_bytes")?,
                column_int64: load_sym(&lib, b"sqlite3_column_int64\0", "sqlite3_column_int64")?,
                errmsg: load_sym(&lib, b"sqlite3_errmsg\0", "sqlite3_errmsg")?,
                free: load_sym(&lib, b"sqlite3_free\0", "sqlite3_free")?,
                busy_timeout: load_sym(&lib, b"sqlite3_busy_timeout\0", "sqlite3_busy_timeout")?,
                libversion: load_sym(&lib, b"sqlite3_libversion\0", "sqlite3_libversion")?,
                _lib: lib,
            })
        }
    }

    pub fn version(&self) -> String {
        unsafe {
            let ptr = (self.libversion)();
            if ptr.is_null() {
                return String::new();
            }
            CStr::from_ptr(ptr).to_string_lossy().into_owned()
        }
    }
}

pub(crate) struct StmtResetGuard<'a> {
    db: &'a RawDb,
    stmt: NonNull<sqlite3_stmt>,
}

impl Drop for StmtResetGuard<'_> {
    fn drop(&mut self) {
        self.db.reset(self.stmt);
    }
}

pub(crate) struct RawDb {
    api: WinSqliteApi,
    ptr: NonNull<sqlite3>,
}

// SAFETY: SQLite connection handle is exclusively owned by `RawDb` and never shared without `&mut`.
unsafe impl Send for RawDb {}

impl RawDb {
    pub fn open(path: &str) -> Result<Self, SqliteError> {
        Self::open_with_flags(path, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, 5_000)
    }

    pub fn open_readonly(path: &str) -> Result<Self, SqliteError> {
        let db = Self::open_with_flags(path, SQLITE_OPEN_READONLY, 1_000)?;
        db.exec(
            "PRAGMA query_only = ON;\
             PRAGMA temp_store = MEMORY;\
             PRAGMA cache_size = -16384;\
             PRAGMA busy_timeout = 1000;",
        )?;
        Ok(db)
    }

    fn open_with_flags(path: &str, flags: c_int, busy_ms: c_int) -> Result<Self, SqliteError> {
        let api = WinSqliteApi::load_default()?;
        let c_path = CString::new(path).map_err(|_| SqliteError::InteriorNul)?;
        let mut db: *mut sqlite3 = ptr::null_mut();
        let rc = unsafe { (api.open_v2)(c_path.as_ptr(), &mut db, flags, ptr::null()) };
        if rc != SQLITE_OK || db.is_null() {
            let msg = if db.is_null() {
                "sqlite3_open_v2 returned null".to_string()
            } else {
                let m = unsafe { CStr::from_ptr((api.errmsg)(db)) }
                    .to_string_lossy()
                    .into_owned();
                unsafe { (api.close_v2)(db) };
                m
            };
            return Err(SqliteError::Sqlite {
                code: rc,
                message: msg,
            });
        }
        unsafe { (api.busy_timeout)(db, busy_ms) };
        Ok(Self {
            api,
            ptr: unsafe { NonNull::new_unchecked(db) },
        })
    }

    pub fn version(&self) -> String {
        self.api.version()
    }

    pub fn exec(&self, sql: &str) -> Result<(), SqliteError> {
        let c_sql = CString::new(sql).map_err(|_| SqliteError::InteriorNul)?;
        let mut errmsg: *mut c_char = ptr::null_mut();
        let rc = unsafe {
            (self.api.exec)(
                self.ptr.as_ptr(),
                c_sql.as_ptr(),
                ptr::null(),
                ptr::null_mut(),
                &mut errmsg,
            )
        };
        if rc != SQLITE_OK {
            let message = if !errmsg.is_null() {
                let s = unsafe { CStr::from_ptr(errmsg) }
                    .to_string_lossy()
                    .into_owned();
                unsafe { (self.api.free)(errmsg.cast()) };
                s
            } else {
                self.last_errmsg()
            };
            return Err(SqliteError::Sqlite { code: rc, message });
        }
        Ok(())
    }

    pub fn prepare(&self, sql: &str) -> Result<NonNull<sqlite3_stmt>, SqliteError> {
        let mut stmt: *mut sqlite3_stmt = ptr::null_mut();
        let rc = unsafe {
            (self.api.prepare_v2)(
                self.ptr.as_ptr(),
                sql.as_ptr().cast(),
                sql.len() as c_int,
                &mut stmt,
                ptr::null_mut(),
            )
        };
        if rc != SQLITE_OK || stmt.is_null() {
            return Err(SqliteError::Sqlite {
                code: rc,
                message: self.last_errmsg(),
            });
        }
        Ok(unsafe { NonNull::new_unchecked(stmt) })
    }

    pub fn reset(&self, stmt: NonNull<sqlite3_stmt>) {
        unsafe {
            (self.api.reset)(stmt.as_ptr());
            (self.api.clear_bindings)(stmt.as_ptr());
        }
    }

    pub(crate) fn reset_guard(&self, stmt: NonNull<sqlite3_stmt>) -> StmtResetGuard<'_> {
        self.reset(stmt);
        StmtResetGuard { db: self, stmt }
    }

    pub fn finalize(&self, stmt: NonNull<sqlite3_stmt>) {
        unsafe {
            (self.api.finalize)(stmt.as_ptr());
        }
    }

    pub fn bind_text(
        &self,
        stmt: NonNull<sqlite3_stmt>,
        col: c_int,
        val: &str,
    ) -> Result<(), SqliteError> {
        let rc = unsafe {
            (self.api.bind_text)(
                stmt.as_ptr(),
                col,
                val.as_ptr().cast(),
                val.len() as c_int,
                SQLITE_TRANSIENT,
            )
        };
        self.check_rc(rc)
    }

    pub fn bind_opt_text(
        &self,
        stmt: NonNull<sqlite3_stmt>,
        col: c_int,
        val: Option<&str>,
    ) -> Result<(), SqliteError> {
        match val {
            Some(v) => self.bind_text(stmt, col, v),
            None => {
                let rc = unsafe { (self.api.bind_null)(stmt.as_ptr(), col) };
                self.check_rc(rc)
            }
        }
    }

    pub fn bind_i64(
        &self,
        stmt: NonNull<sqlite3_stmt>,
        col: c_int,
        val: i64,
    ) -> Result<(), SqliteError> {
        let rc = unsafe { (self.api.bind_int64)(stmt.as_ptr(), col, val) };
        self.check_rc(rc)
    }

    pub fn step(&self, stmt: NonNull<sqlite3_stmt>) -> Result<c_int, SqliteError> {
        let rc = unsafe { (self.api.step)(stmt.as_ptr()) };
        if rc == SQLITE_ROW || rc == SQLITE_DONE {
            Ok(rc)
        } else {
            Err(SqliteError::Sqlite {
                code: rc,
                message: self.last_errmsg(),
            })
        }
    }

    pub fn col_str(&self, stmt: NonNull<sqlite3_stmt>, col: c_int) -> String {
        unsafe {
            let ptr = (self.api.column_text)(stmt.as_ptr(), col);
            if ptr.is_null() {
                return String::new();
            }
            let len = (self.api.column_bytes)(stmt.as_ptr(), col).max(0) as usize;
            let bytes = std::slice::from_raw_parts(ptr, len);
            String::from_utf8_lossy(bytes).into_owned()
        }
    }

    pub fn col_opt_str(&self, stmt: NonNull<sqlite3_stmt>, col: c_int) -> Option<String> {
        unsafe {
            let ptr = (self.api.column_text)(stmt.as_ptr(), col);
            if ptr.is_null() {
                return None;
            }
            let len = (self.api.column_bytes)(stmt.as_ptr(), col).max(0) as usize;
            let bytes = std::slice::from_raw_parts(ptr, len);
            Some(String::from_utf8_lossy(bytes).into_owned())
        }
    }

    pub fn col_i64(&self, stmt: NonNull<sqlite3_stmt>, col: c_int) -> i64 {
        unsafe { (self.api.column_int64)(stmt.as_ptr(), col) }
    }

    fn check_rc(&self, rc: c_int) -> Result<(), SqliteError> {
        if rc == SQLITE_OK {
            Ok(())
        } else {
            Err(SqliteError::Sqlite {
                code: rc,
                message: self.last_errmsg(),
            })
        }
    }

    fn last_errmsg(&self) -> String {
        unsafe {
            let ptr = (self.api.errmsg)(self.ptr.as_ptr());
            if ptr.is_null() {
                "unknown sqlite error".to_string()
            } else {
                CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }
}

impl Drop for RawDb {
    fn drop(&mut self) {
        unsafe {
            (self.api.close_v2)(self.ptr.as_ptr());
        }
    }
}
