//! Files the webview shows in a tab of its own instead of their default app.
//! Only a regular file that open_path.rs would open qualifies. An image,
//! audio or video file is one by its extension, the formats WebKit on macOS
//! shows; a .pdf never is, whatever it holds, so it keeps its default app; any
//! other file is text when it is at most TEXT_MAX bytes and its first SNIFF bytes hold no NUL
//! and are UTF-8 up to the cut, and markdown among text by its extension.
//! Anything else keeps its default app.
//!
//! The asset protocol serves a file it cannot identify as text/html, so HTML
//! named .png is served as HTML. Media is safe as <img>, <audio> and <video>
//! never render HTML. No asset URL is ever framed or navigated to.
//!
//! A Markdown preview shows the images its file names, which nobody clicked:
//! only those inside the file's repo, or beside a file that is in none
//! (view_image). One a path in the terminal names shows while ⌘ is held on the
//! link, wherever it is, by the gate a click goes through (peek_image).

use std::ffi::{CString, OsString};
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::open_path::{self, Action};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Text,
    Markdown,
    Image,
    Audio,
    Video,
}

const IMAGES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "heic", "heif", "tif", "tiff"];
const AUDIO: &[&str] = &["mp3", "m4a", "aac", "wav", "aif", "aiff", "flac"];
const VIDEO: &[&str] = &["mp4", "m4v", "mov", "webm"];
const MARKDOWN: &[&str] = &["md", "markdown"];

pub const TEXT_MAX: u64 = 2 * 1024 * 1024;
const SNIFF: u64 = 8 * 1024;

/// At most n bytes from the start of f.
pub(crate) fn head(f: &File, n: u64) -> io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    f.take(n).read_to_end(&mut buf)?;
    Ok(buf)
}

/// What the webview shows canonical as, by the rule above; None for its
/// default app.
pub fn kind_of(canonical: &Path, meta: &Metadata) -> io::Result<Option<Kind>> {
    if !meta.is_file() {
        return Ok(None);
    }
    let ext = canonical.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    let ext = ext.as_str();
    for (list, kind) in [(IMAGES, Kind::Image), (AUDIO, Kind::Audio), (VIDEO, Kind::Video)] {
        if list.contains(&ext) {
            return Ok(Some(kind));
        }
    }
    // Preview shows a PDF better than a tab could, and its bytes may well pass
    // for text.
    if ext == "pdf" {
        return Ok(None);
    }
    // What is read is judged by the handle's own metadata, so a file swapped
    // in after meta cannot slip by; nonblocking, so a FIFO cannot hang the open.
    let f = OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK).open(canonical)?;
    let opened = f.metadata()?;
    if !opened.is_file() {
        return Ok(None);
    }
    let len = opened.len();
    if len > TEXT_MAX {
        return Ok(None);
    }
    let sniff = head(&f, SNIFF)?;
    let utf8 = match std::str::from_utf8(&sniff) {
        Ok(_) => true,
        // A character the cut split in two; at the file's own end it is broken.
        Err(e) => e.error_len().is_none() && (sniff.len() as u64) < len,
    };
    if sniff.contains(&0) || !utf8 {
        return Ok(None);
    }
    Ok(Some(if MARKDOWN.contains(&ext) { Kind::Markdown } else { Kind::Text }))
}

#[derive(Serialize)]
pub struct Viewable {
    path: PathBuf,
    kind: Kind,
}

// The static assetProtocol scope is empty: here, in view_image and in
// peek_image a file is allowed, one at a time and only just after it was
// judged, so the scope never holds a folder, a glob or anything the gate in
// open_path.rs would reveal. A tab asks this on every show, which judges a
// restored tab afresh.
#[tauri::command]
pub async fn view_path(app: AppHandle, path: String) -> Result<Viewable, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
        let (_, action) = open_path::resolve(&path, "", Path::new(&home), &open_path::handler_id)?;
        let (path, kind) = match action {
            Action::Revealed { why } => return Err(why),
            Action::Opened => return Err("it opens in its default app".to_string()),
            Action::View { path, kind } => (path, kind),
        };
        // Text comes through read_text; the rest is loaded by URL.
        if !matches!(kind, Kind::Text | Kind::Markdown) {
            app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())?;
        }
        Ok(Viewable { path, kind })
    })
    .await
    .map_err(|e| e.to_string())?
}

const OUTSIDE: &str = "outside the file's repo or folder";

/// path without its `.` and `..`, by name alone.
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            // At the root there is nothing to pop, and `/..` is the root.
            Component::ParentDir => {
                out.pop();
            }
            c => out.push(c),
        }
    }
    out
}

/// The image the Markdown file names as src, a path relative to the file's
/// folder or absolute, for its preview. The preview loads it with no click, so
/// a file must not reach wherever it likes: the image has to be inside repo
/// when the file is, else inside the file's own folder. The name is checked
/// before the disk is asked about it, and the canonical path, as a link inside
/// may lead out, before the gate opens the file to judge it.
fn preview_image(file: &Path, src: &str, repo: Option<&Path>, home: &Path, handler: &dyn Fn(&Path) -> Option<String>) -> Result<PathBuf, String> {
    let file = std::fs::canonicalize(file).map_err(open_path::io_error)?;
    let folder = file.parent().ok_or("the file has no folder")?;
    let root = match repo.and_then(|r| std::fs::canonicalize(r).ok()) {
        Some(repo) if file.starts_with(&repo) => repo,
        _ => folder.to_path_buf(),
    };
    let named = lexical(&folder.join(src));
    if !named.starts_with(&root) {
        return Err(OUTSIDE.to_string());
    }
    let canonical = std::fs::canonicalize(&named).map_err(open_path::io_error)?;
    if !canonical.starts_with(&root) {
        return Err(OUTSIDE.to_string());
    }
    let (canonical, action) = open_path::resolve(canonical.to_str().ok_or(NOT_UTF8)?, "", home, handler)?;
    // The gate resolves the path again, and a link may have been put there since.
    if !canonical.starts_with(&root) {
        return Err(OUTSIDE.to_string());
    }
    match action {
        Action::View { kind: Kind::Image, .. } => Ok(canonical),
        _ => Err("not an image the app shows".to_string()),
    }
}

/// Lets the webview load an image a Markdown preview shows (preview_image),
/// and names it.
#[tauri::command]
pub async fn view_image(app: AppHandle, file: String, src: String, repo: Option<String>) -> Result<PathBuf, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
        let path = preview_image(Path::new(&file), &src, repo.as_deref().map(Path::new), Path::new(&home), &open_path::handler_id)?;
        app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())?;
        Ok(path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The image a click on a path in the terminal would show in a tab; None when
/// the click would do anything else.
fn peeked(path: &str, host: &str, home: &Path, handler: &dyn Fn(&Path) -> Option<String>) -> Result<Option<PathBuf>, String> {
    let (_, action) = open_path::resolve(path, host, home, handler)?;
    Ok(match action {
        Action::View { path, kind: Kind::Image } => Some(path),
        _ => None,
    })
}

/// Lets the webview load the image a terminal link names, and names it, for the
/// preview shown while ⌘ is held on the link. Nobody clicked, but ⌘ held on one
/// link points at that file as a click does, so unlike a Markdown preview's it
/// may be anywhere: agents write their screenshots to temporary folders. It
/// takes one of the slots of the hover's other questions, and shows nothing
/// when none is free.
#[tauri::command]
pub async fn peek_image(app: AppHandle, path: String, host: String) -> Result<Option<PathBuf>, String> {
    let Some(slot) = open_path::SLOTS.take() else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
        let image = peeked(&path, &host, Path::new(&home), &open_path::handler_id)?;
        if let Some(path) = &image {
            app.asset_protocol_scope().allow_file(path).map_err(|e| e.to_string())?;
        }
        Ok(image)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A file's modification time and length, which a save compares to tell
/// whether the file is still the one the text was read from.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Stamp {
    secs: u64,
    nanos: u32,
    len: u64,
}

impl Stamp {
    pub(crate) fn of(meta: &Metadata) -> io::Result<Stamp> {
        let modified = meta.modified()?.duration_since(UNIX_EPOCH).map_err(|_| io::Error::other("modified before 1970"))?;
        Ok(Stamp { secs: modified.as_secs(), nanos: modified.subsec_nanos(), len: meta.len() })
    }

    pub(crate) fn unix_ms(&self) -> u64 {
        self.secs * 1000 + u64::from(self.nanos) / 1_000_000
    }
}

pub const CHANGED_ON_DISK: &str = "changed on disk";
const NOT_REGULAR: &str = "not a regular file";
const READ_ONLY: &str = "read-only";
pub(crate) const TOO_LARGE: &str = "larger than 2 MiB";
pub(crate) const NOT_UTF8: &str = "not UTF-8 text";

/// The stamp of the file at canonical itself; a symlink put in its place is
/// not followed, as the rename would replace the link.
fn stamp(canonical: &Path) -> Result<Stamp, String> {
    let meta = std::fs::symlink_metadata(canonical).map_err(open_path::io_error)?;
    if !meta.is_file() {
        return Err(NOT_REGULAR.to_string());
    }
    Stamp::of(&meta).map_err(open_path::io_error)
}

#[derive(Debug, Serialize)]
pub struct Contents {
    pub(crate) text: String,
    stamp: Stamp,
}

pub(crate) fn read(path: &Path) -> Result<Contents, String> {
    let canonical = std::fs::canonicalize(path).map_err(open_path::io_error)?;
    // Nonblocking, so a FIFO cannot hang the open; not following a link, as
    // one at a canonical path can only have been swapped in since. The stamp
    // is the handle's, taken before the read, so a change during the read
    // shows on save.
    let f = OpenOptions::new().read(true).custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW).open(canonical).map_err(open_path::io_error)?;
    let meta = f.metadata().map_err(open_path::io_error)?;
    if !meta.is_file() {
        return Err(NOT_REGULAR.to_string());
    }
    if meta.len() > TEXT_MAX {
        return Err(TOO_LARGE.to_string());
    }
    let stamp = Stamp::of(&meta).map_err(open_path::io_error)?;
    let mut bytes = Vec::new();
    // Bounded, as the file can grow after its length was taken.
    (&f).take(TEXT_MAX + 1).read_to_end(&mut bytes).map_err(open_path::io_error)?;
    if bytes.len() as u64 > TEXT_MAX {
        return Err(TOO_LARGE.to_string());
    }
    // Strict: a lossy read would be saved back lossy.
    let text = String::from_utf8(bytes).map_err(|_| NOT_UTF8.to_string())?;
    Ok(Contents { text, stamp })
}

/// Gives f what the original has beyond its content: mode, owner, flags, ACLs
/// and extended attributes such as Finder tags, which a plain new file lacks.
fn copy_metadata(original: &Path, f: &File) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    let src = File::open(original).map_err(open_path::io_error)?;
    // SAFETY: both descriptors are open for the call; a null state is allowed.
    let rc = unsafe { libc::fcopyfile(src.as_raw_fd(), f.as_raw_fd(), std::ptr::null_mut(), libc::COPYFILE_METADATA) };
    if rc != 0 {
        return Err(open_path::io_error(io::Error::last_os_error()));
    }
    Ok(())
}

/// Puts text in place of the file at canonical and returns its new stamp;
/// with expect, only while the file's stamp is still expect, else
/// CHANGED_ON_DISK. The text goes to a temporary file beside it that is then
/// renamed over it, so a failed write, a full disk say, leaves the original
/// whole. The temporary file is made with create_new, so a file or symlink
/// already at its name is never truncated or followed. The stamp is compared
/// again just before the rename, so a change made while the text was being
/// written is not silently lost; one in the instant between that check and the
/// rename still is. The mode, owner, flags, ACLs and extended attributes carry
/// over (a failure to copy them stops the save), and another hard link to the
/// file keeps the old text.
fn replace(canonical: &Path, text: &str, expect: Option<Stamp>) -> Result<Stamp, String> {
    let meta = std::fs::metadata(canonical).map_err(open_path::io_error)?;
    if !meta.is_file() {
        return Err(NOT_REGULAR.to_string());
    }
    let before = Stamp::of(&meta).map_err(open_path::io_error)?;
    if expect.is_some_and(|e| e != before) {
        return Err(CHANGED_ON_DISK.to_string());
    }
    // The rename needs only the folder to be writable, so it would replace a
    // file the user cannot write.
    let c = CString::new(canonical.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
    // SAFETY: c ends in NUL.
    if unsafe { libc::access(c.as_ptr(), libc::W_OK) } != 0 {
        let e = io::Error::last_os_error();
        return Err(match e.raw_os_error() {
            Some(libc::EACCES | libc::EPERM | libc::EROFS) => READ_ONLY.to_string(),
            _ => open_path::io_error(e),
        });
    }
    let mut name = OsString::from(".");
    name.push(canonical.file_name().ok_or(NOT_REGULAR)?);
    name.push(format!(".vaquita-{}.tmp", std::process::id()));
    let tmp = canonical.with_file_name(&name);
    let mut f = match OpenOptions::new().write(true).create_new(true).open(&tmp) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            return Err(format!("a temporary file is in the way: {}", name.to_string_lossy()));
        }
        Err(e) => return Err(open_path::io_error(e)),
    };
    let written = (|| {
        copy_metadata(canonical, &f)?;
        f.write_all(text.as_bytes()).map_err(open_path::io_error)?;
        f.sync_all().map_err(open_path::io_error)?;
        // The rename keeps the inode, so this is the saved file's stamp.
        let after = Stamp::of(&f.metadata().map_err(open_path::io_error)?).map_err(open_path::io_error)?;
        if stamp(canonical)? != before {
            return Err(CHANGED_ON_DISK.to_string());
        }
        std::fs::rename(&tmp, canonical).map_err(open_path::io_error)?;
        Ok(after)
    })();
    if written.is_err() {
        // This call made tmp, so nobody else's file is removed.
        if let Err(e) = std::fs::remove_file(&tmp) {
            eprintln!("vaquita: remove {}: {e}", tmp.display());
        }
    }
    written
}

#[tauri::command]
pub async fn read_text(path: String) -> Result<Contents, String> {
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&path))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn write_text(path: String, text: String, expect: Option<Stamp>) -> Result<Stamp, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = std::fs::canonicalize(&path).map_err(open_path::io_error)?;
        replace(&canonical, &text, expect)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::open_path::tests::{dir, file};

    fn kind(name: &str, ext: &str, bytes: &[u8]) -> Option<Kind> {
        let p = file(&dir(&format!("kind-{name}")), &format!("f{ext}"), 0o644);
        std::fs::write(&p, bytes).unwrap();
        kind_of(&p, &std::fs::metadata(&p).unwrap()).unwrap()
    }

    const OVER: usize = TEXT_MAX as usize + 1;

    fn opener(_: &Path) -> Option<String> {
        Some("com.apple.Preview".to_string())
    }

    /// A repo with README.md, docs/guide.md and docs/shot.png, and a folder
    /// beside it with out.png; canonical paths.
    fn image_repo(name: &str) -> (PathBuf, PathBuf) {
        let d = std::fs::canonicalize(dir(&format!("image-{name}"))).unwrap();
        let (repo, other) = (d.join("repo"), d.join("other"));
        std::fs::create_dir_all(repo.join("docs")).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        file(&repo, "README.md", 0o644);
        file(&repo.join("docs"), "guide.md", 0o644);
        file(&repo.join("docs"), "shot.png", 0o644);
        file(&other, "out.png", 0o644);
        (repo, other)
    }

    fn image(file: &Path, src: &str, repo: Option<&Path>) -> Result<PathBuf, String> {
        preview_image(file, src, repo, Path::new("/nonexistent-home"), &opener)
    }

    #[test]
    fn a_preview_shows_an_image_inside_its_repo() {
        let (repo, _) = image_repo("inside");
        let shot = repo.join("docs/shot.png");
        assert_eq!(image(&repo.join("README.md"), "docs/shot.png", Some(&repo)), Ok(shot.clone()));
        assert_eq!(image(&repo.join("README.md"), "./docs/../docs/shot.png", Some(&repo)), Ok(shot.clone()));
        // Up from the file's folder, still in the repo; and by its full path.
        file(&repo, "logo.png", 0o644);
        assert_eq!(image(&repo.join("docs/guide.md"), "../logo.png", Some(&repo)), Ok(repo.join("logo.png")));
        assert_eq!(image(&repo.join("README.md"), shot.to_str().unwrap(), Some(&repo)), Ok(shot));
    }

    #[test]
    fn a_preview_shows_no_image_outside_its_repo() {
        let (repo, other) = image_repo("outside");
        let readme = repo.join("README.md");
        assert_eq!(image(&readme, "../other/out.png", Some(&repo)), Err(OUTSIDE.to_string()));
        assert_eq!(image(&readme, other.join("out.png").to_str().unwrap(), Some(&repo)), Err(OUTSIDE.to_string()));
        // Refused by its name, before the disk could say it is not there.
        assert_eq!(image(&readme, "../../../../nowhere/x.png", Some(&repo)), Err(OUTSIDE.to_string()));
        // A link inside the repo that leads out of it.
        std::os::unix::fs::symlink(other.join("out.png"), repo.join("link.png")).unwrap();
        assert_eq!(image(&readme, "link.png", Some(&repo)), Err(OUTSIDE.to_string()));
        // Also when what it leads to cannot be read: nothing outside is opened to be judged.
        let locked = file(&other, "locked.png", 0o000);
        std::os::unix::fs::symlink(&locked, repo.join("locked.png")).unwrap();
        assert_eq!(image(&readme, "locked.png", Some(&repo)), Err(OUTSIDE.to_string()));
        std::os::unix::fs::symlink(other.join("gone.png"), repo.join("dangling.png")).unwrap();
        assert_eq!(image(&readme, "dangling.png", Some(&repo)), Err("no such file".to_string()));
    }

    #[test]
    fn a_file_in_no_repo_shows_images_from_its_own_folder_only() {
        let (repo, other) = image_repo("norepo");
        let guide = repo.join("docs/guide.md");
        assert_eq!(image(&guide, "shot.png", None), Ok(repo.join("docs/shot.png")));
        file(&repo, "logo.png", 0o644);
        assert_eq!(image(&guide, "../logo.png", None), Err(OUTSIDE.to_string()));
        // A repo the file is not in bounds nothing: the file's folder does.
        assert_eq!(image(&guide, "shot.png", Some(&other)), Ok(repo.join("docs/shot.png")));
        assert_eq!(image(&guide, "../logo.png", Some(&other)), Err(OUTSIDE.to_string()));
    }

    #[test]
    fn a_preview_shows_only_images() {
        let (repo, _) = image_repo("kinds");
        let readme = repo.join("README.md");
        assert_eq!(image(&readme, "docs/guide.md", Some(&repo)), Err("not an image the app shows".to_string()));
        file(&repo, "clip.mp4", 0o644);
        assert_eq!(image(&readme, "clip.mp4", Some(&repo)), Err("not an image the app shows".to_string()));
        assert_eq!(image(&readme, "docs", Some(&repo)), Err("not an image the app shows".to_string()));
        assert_eq!(image(&readme, "missing.png", Some(&repo)), Err("no such file".to_string()));
    }

    #[test]
    fn a_terminal_link_peeks_only_at_what_a_click_shows_as_an_image() {
        let (repo, other) = image_repo("peek");
        let peek = |p: &Path, host: &str| peeked(p.to_str().unwrap(), host, Path::new("/nonexistent-home"), &opener);
        assert_eq!(peek(&repo.join("docs/shot.png"), ""), Ok(Some(repo.join("docs/shot.png"))));
        // By its canonical path, the one that was judged.
        std::os::unix::fs::symlink(other.join("out.png"), repo.join("link")).unwrap();
        assert_eq!(peek(&repo.join("link"), ""), Ok(Some(other.join("out.png"))));
        assert_eq!(peek(&file(&repo, "run.png", 0o755), ""), Ok(None));
        assert_eq!(peek(&file(&repo, "clip.mp4", 0o644), ""), Ok(None));
        assert_eq!(peek(&repo.join("README.md"), ""), Ok(None));
        assert_eq!(peek(&repo, ""), Ok(None));
        assert_eq!(peek(&repo.join("missing.png"), ""), Err("no such file".to_string()));
        assert!(peek(&repo.join("docs/shot.png"), "elsewhere.example.com").is_err());
    }

    #[test]
    fn markdown_is_text_named_md_under_the_cap() {
        assert_eq!(kind("md", ".md", b"# Title\n"), Some(Kind::Markdown));
        assert_eq!(kind("mdcase", ".Markdown", b"# Title\n"), Some(Kind::Markdown));
        assert_eq!(kind("mdbig", ".md", &vec![b'a'; OVER]), None);
    }

    #[test]
    fn media_is_known_by_its_extension() {
        assert_eq!(kind("png", ".png", b"\x89PNG\0"), Some(Kind::Image));
        assert_eq!(kind("mp3", ".mp3", b"\0"), Some(Kind::Audio));
        assert_eq!(kind("mov", ".mov", b"\0"), Some(Kind::Video));
    }

    #[test]
    fn a_pdf_is_never_shown_in_the_app() {
        // Plain ASCII passes for text, yet a .pdf keeps its default app.
        assert_eq!(kind("pdf", ".pdf", b"%PDF-1.7\n"), None);
        assert_eq!(kind("fakepdf", ".pdf", b"<html><script></script></html>"), None);
        assert_eq!(kind("bigpdf", ".PDF", &vec![b'a'; OVER]), None);
    }

    #[test]
    fn text_is_utf8_without_nul_under_the_cap() {
        assert_eq!(kind("plain", "", "all: build\n# é\n".as_bytes()), Some(Kind::Text));
        assert_eq!(kind("nul", ".txt", b"a\0b"), None);
        assert_eq!(kind("big", ".txt", &vec![b'a'; OVER]), None);
        assert_eq!(kind("latin1", ".txt", b"caf\xe9 au lait"), None);
    }

    #[test]
    fn a_character_split_by_the_sniff_is_still_text() {
        let mut cut = vec![b'a'; SNIFF as usize - 1];
        cut.extend("é".as_bytes());
        assert_eq!(kind("cut", ".txt", &cut), Some(Kind::Text));
        // The same broken tail at the file's own end is not.
        assert_eq!(kind("tail", ".txt", b"ab\xc3"), None);
    }

    #[test]
    fn a_three_byte_character_cut_after_its_first_byte_is_still_text() {
        let mut cut = vec![b'a'; SNIFF as usize - 1];
        cut.extend("한".as_bytes());
        assert_eq!(kind("cut3", ".txt", &cut), Some(Kind::Text));
    }

    #[test]
    fn a_folder_is_not_shown() {
        let d = dir("kind-folder");
        assert_eq!(kind_of(&d, &std::fs::metadata(&d).unwrap()).unwrap(), None);
    }

    use std::os::unix::fs::PermissionsExt;

    fn text_file(name: &str, text: &str) -> PathBuf {
        let p = file(&dir(&format!("text-{name}")), "notes.txt", 0o644);
        std::fs::write(&p, text).unwrap();
        p
    }

    fn content(p: &Path) -> String {
        std::fs::read_to_string(p).unwrap()
    }

    // Every write below changes the length, so a stamp differs even where the
    // clock is too coarse to tell two writes apart.

    #[test]
    fn a_read_gives_the_text_and_its_stamp() {
        let p = text_file("read", "héllo\n");
        let r = read(&p).unwrap();
        assert_eq!(r.text, "héllo\n");
        assert_eq!(r.stamp, stamp(&p).unwrap());
    }

    #[test]
    fn a_write_with_the_read_stamp_saves_and_gives_a_new_one() {
        let p = text_file("write", "one\n");
        let old = read(&p).unwrap().stamp;
        let new = replace(&p, "one two\n", Some(old)).unwrap();
        assert_ne!(new, old);
        assert_eq!(new, stamp(&p).unwrap());
        assert_eq!(content(&p), "one two\n");
    }

    #[test]
    fn a_write_with_a_stale_stamp_leaves_the_file() {
        let p = text_file("stale", "one\n");
        let old = read(&p).unwrap().stamp;
        std::fs::write(&p, "changed elsewhere\n").unwrap();
        assert_eq!(replace(&p, "mine\n", Some(old)).unwrap_err(), CHANGED_ON_DISK);
        assert_eq!(content(&p), "changed elsewhere\n");
        // Without a stamp it writes whatever is there.
        replace(&p, "mine\n", None).unwrap();
        assert_eq!(content(&p), "mine\n");
    }

    #[test]
    fn a_write_keeps_the_mode() {
        let p = file(&dir("text-mode"), "notes.txt", 0o640);
        replace(&p, "longer text\n", None).unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o640);
    }

    #[test]
    fn a_write_keeps_extended_attributes() {
        let p = text_file("xattr", "one\n");
        let name = CString::new("user.vaquita-test").unwrap();
        let c = CString::new(p.as_os_str().as_bytes()).unwrap();
        // SAFETY: both strings end in NUL and the value is 3 bytes.
        let rc = unsafe { libc::setxattr(c.as_ptr(), name.as_ptr(), b"abc".as_ptr().cast(), 3, 0, 0) };
        assert_eq!(rc, 0, "{}", io::Error::last_os_error());
        replace(&p, "one two\n", None).unwrap();
        let mut buf = [0u8; 8];
        // SAFETY: buf has room for the 8 bytes asked.
        let n = unsafe { libc::getxattr(c.as_ptr(), name.as_ptr(), buf.as_mut_ptr().cast(), 8, 0, 0) };
        assert_eq!(&buf[..n.max(0) as usize], b"abc");
    }

    #[test]
    fn a_read_only_file_is_not_replaced() {
        let p = file(&dir("text-ro"), "notes.txt", 0o444);
        assert_eq!(replace(&p, "longer text\n", None).unwrap_err(), READ_ONLY);
        assert_eq!(content(&p), "x");
        let names: Vec<_> = std::fs::read_dir(p.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names, ["notes.txt"]);
    }

    #[test]
    fn a_write_into_a_folder_it_cannot_write_leaves_everything() {
        let p = text_file("readonly", "one\n");
        let d = p.parent().unwrap();
        std::fs::set_permissions(d, std::fs::Permissions::from_mode(0o500)).unwrap();
        let r = replace(&p, "one two\n", None);
        let names: Vec<_> = std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name()).collect();
        std::fs::set_permissions(d, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(r.unwrap_err(), "Permission denied (os error 13)");
        assert_eq!(content(&p), "one\n");
        assert_eq!(names, ["notes.txt"]);
    }

    #[test]
    fn a_file_at_the_temporary_name_is_left_alone() {
        let p = text_file("inway", "one\n");
        let name = format!(".notes.txt.vaquita-{}.tmp", std::process::id());
        let tmp = p.with_file_name(&name);
        std::fs::write(&tmp, "someone else's\n").unwrap();
        assert_eq!(replace(&p, "one two\n", None).unwrap_err(), format!("a temporary file is in the way: {name}"));
        assert_eq!(content(&p), "one\n");
        assert_eq!(content(&tmp), "someone else's\n");
    }

    #[test]
    fn a_missing_or_binary_file_is_not_read() {
        let p = text_file("bad", "");
        assert_eq!(read(&p.with_file_name("missing.txt")).unwrap_err(), "no such file");
        std::fs::write(&p, b"caf\xe9").unwrap();
        assert_eq!(read(&p).unwrap_err(), "not UTF-8 text");
    }
}
