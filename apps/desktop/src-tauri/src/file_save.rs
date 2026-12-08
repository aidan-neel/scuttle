use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

pub const MAX_SAVE_BYTES: usize = 32 * 1024 * 1024;
const MAX_FILE_NAME_BYTES: usize = 200;
const MAX_COLLISION_SUFFIX: u32 = 999;
const MAX_EXTENSION_CHARS: usize = 16;
const FALLBACK_FILE_NAME: &str = "download";
const WINDOWS_RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileInput {
    pub file_name: String,
    pub base64: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub path: String,
    pub file_name: String,
}

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    #[error("The file to save was not valid base64 data.")]
    InvalidBase64,
    #[error("The file is larger than the 32 MB the desktop app can save.")]
    TooLarge,
    #[error("Could not save \"{name}\" in {dir}: {source}")]
    Io {
        name: String,
        dir: String,
        source: std::io::Error,
    },
    #[error(
        "Could not save \"{name}\": {dir} already has {MAX_COLLISION_SUFFIX} copies. Remove some and try again."
    )]
    Exhausted { name: String, dir: String },
}

pub fn save(dir: &Path, input: &SaveFileInput) -> Result<SavedFile, SaveError> {
    let bytes = decode_base64(&input.base64)?;

    write_unique(dir, &input.file_name, &bytes)
}

pub fn decode_base64(encoded: &str) -> Result<Vec<u8>, SaveError> {
    let valid_alphabet = encoded
        .trim_end_matches('=')
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/');
    if !encoded.len().is_multiple_of(4) || !valid_alphabet {
        return Err(SaveError::InvalidBase64);
    }
    if encoded.len() / 4 * 3 > MAX_SAVE_BYTES + 2 {
        return Err(SaveError::TooLarge);
    }

    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| SaveError::InvalidBase64)?;
    if bytes.len() > MAX_SAVE_BYTES {
        return Err(SaveError::TooLarge);
    }

    Ok(bytes)
}

pub fn sanitize_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let replaced: String = base
        .chars()
        .map(|c| if is_unsafe(c) { '_' } else { c })
        .collect();
    let cleaned: String = replaced
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .nfc()
        .collect();
    if cleaned.is_empty() {
        return FALLBACK_FILE_NAME.to_owned();
    }

    let named = if is_windows_reserved(&cleaned) {
        format!("_{cleaned}")
    } else {
        cleaned
    };
    if named.len() <= MAX_FILE_NAME_BYTES {
        return named;
    }

    let (stem, extension) = split_extension(&named);
    let kept = truncate_to_bytes(stem, MAX_FILE_NAME_BYTES.saturating_sub(extension.len()));
    let kept = kept.trim_end();
    let stem = if kept.is_empty() {
        FALLBACK_FILE_NAME
    } else {
        kept
    };

    format!("{stem}{extension}")
}

pub fn write_unique(dir: &Path, file_name: &str, bytes: &[u8]) -> Result<SavedFile, SaveError> {
    let name = sanitize_file_name(file_name);
    let io_error = |source| SaveError::Io {
        name: name.clone(),
        dir: dir.display().to_string(),
        source,
    };
    fs::create_dir_all(dir).map_err(io_error)?;

    for attempt in 0..=MAX_COLLISION_SUFFIX {
        let candidate = candidate_name(&name, attempt);
        let path: PathBuf = dir.join(&candidate);
        let file = OpenOptions::new().write(true).create_new(true).open(&path);
        let mut file = match file {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(io_error(error)),
        };
        if let Err(error) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(io_error(error));
        }

        return Ok(SavedFile {
            path: path.display().to_string(),
            file_name: candidate,
        });
    }

    Err(SaveError::Exhausted {
        name,
        dir: dir.display().to_string(),
    })
}

fn is_unsafe(c: char) -> bool {
    c.is_control()
        || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*')
        || ('\u{202a}'..='\u{202e}').contains(&c)
        || ('\u{2066}'..='\u{2069}').contains(&c)
}

fn is_windows_reserved(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|rest| {
            rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() && rest != "0"
        })
    };

    WINDOWS_RESERVED.contains(&stem.as_str()) || numbered("com") || numbered("lpt")
}

fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 && name[dot..].chars().count() <= MAX_EXTENSION_CHARS => {
            name.split_at(dot)
        }
        _ => (name, ""),
    }
}

fn truncate_to_bytes(text: &str, max_bytes: usize) -> &str {
    let end = text
        .char_indices()
        .map(|(index, c)| index + c.len_utf8())
        .take_while(|end| *end <= max_bytes)
        .last()
        .unwrap_or(0);

    &text[..end]
}

fn candidate_name(file_name: &str, attempt: u32) -> String {
    if attempt == 0 {
        return file_name.to_owned();
    }

    let (stem, extension) = split_extension(file_name);

    format!("{stem} ({attempt}){extension}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    #[test]
    fn strips_directories_and_unsafe_characters() {
        assert_eq!(sanitize_file_name("../../etc/pa:ss?wd"), "pa_ss_wd");
        assert_eq!(sanitize_file_name("C:\\Users\\a\\report.pdf"), "report.pdf");
        assert_eq!(
            sanitize_file_name("bad\u{202e}name\u{0007}.txt"),
            "bad_name_.txt"
        );
    }

    #[test]
    fn falls_back_when_nothing_usable_remains() {
        assert_eq!(sanitize_file_name(" ..  "), "download");
        assert_eq!(sanitize_file_name("dir/"), "download");
    }

    #[test]
    fn prefixes_windows_reserved_names() {
        assert_eq!(sanitize_file_name("con"), "_con");
        assert_eq!(sanitize_file_name("LPT1.txt"), "_LPT1.txt");
        assert_eq!(sanitize_file_name("com0.txt"), "com0.txt");
        assert_eq!(sanitize_file_name("console.txt"), "console.txt");
    }

    #[test]
    fn truncates_long_names_on_a_utf8_boundary_and_keeps_the_extension() {
        let name = sanitize_file_name(&format!("{}.json", "é".repeat(150)));

        assert!(name.len() <= MAX_FILE_NAME_BYTES);
        assert!(name.ends_with("é.json"));
    }

    #[test]
    fn rejects_malformed_base64() {
        assert!(matches!(
            decode_base64("abc"),
            Err(SaveError::InvalidBase64)
        ));
        assert!(matches!(
            decode_base64("ab!d"),
            Err(SaveError::InvalidBase64)
        ));
        assert_eq!(decode_base64("aGk=").unwrap_or_default(), b"hi");
    }

    #[test]
    fn rejects_payloads_over_the_size_cap_before_decoding() {
        let encoded = "A".repeat((MAX_SAVE_BYTES / 3 + 2) * 4);

        assert!(matches!(decode_base64(&encoded), Err(SaveError::TooLarge)));
    }

    #[test]
    fn numbers_copies_when_the_name_is_taken() -> Result<(), SaveError> {
        let dir = scratch_dir("save");
        let first = write_unique(&dir, "notes.txt", b"a")?;
        let second = write_unique(&dir, "notes.txt", b"b")?;

        assert_eq!(first.file_name, "notes.txt");
        assert_eq!(second.file_name, "notes (1).txt");
        assert_eq!(fs::read(&second.path).unwrap_or_default(), b"b");
        let _ = fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn numbers_copies_of_names_without_an_extension() {
        assert_eq!(candidate_name("README", 2), "README (2)");
        assert_eq!(candidate_name(".env", 1), ".env (1)");
    }
}
