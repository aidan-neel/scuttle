use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};

use crate::usage_scan::{BucketTotals, ScanProvider};

pub const CHECKPOINT_VERSION: &str = "1";
pub const FINGERPRINT_BYTES: u64 = 256;

#[derive(Debug, Clone, PartialEq)]
pub struct EntryState {
    pub model: String,
    pub hour: String,
    pub totals: BucketTotals,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PrevCumulative {
    pub input: u64,
    pub cached: u64,
    pub cache_write: u64,
    pub output: u64,
}

#[derive(Debug, Clone)]
pub enum CheckpointState {
    Claude {
        fallback_seq: u64,
        dedup: HashMap<String, EntryState>,
    },
    Codex {
        current_model: String,
        prev: PrevCumulative,
        buckets: HashMap<(String, String), BucketTotals>,
    },
}

#[derive(Debug, Clone)]
pub struct ScanCheckpoint {
    pub provider: ScanProvider,
    pub identity: String,
    pub offset: u64,
    pub file_size: u64,
    pub mtime_ns: u64,
    pub fingerprint: String,
    pub session_id: String,
    pub state: CheckpointState,
}

#[derive(Debug, Clone)]
pub struct FileStamp {
    pub identity: String,
    pub size: u64,
    pub mtime_ns: u64,
}

#[cfg(unix)]
fn metadata_identity(meta: &fs::Metadata) -> String {
    use std::os::unix::fs::MetadataExt;
    format!("{}:{}", meta.dev(), meta.ino())
}

#[cfg(windows)]
fn metadata_identity(meta: &fs::Metadata) -> String {
    use std::os::windows::fs::MetadataExt;
    meta.creation_time().to_string()
}

#[cfg(not(any(unix, windows)))]
fn metadata_identity(meta: &fs::Metadata) -> String {
    format!("{}:{}", meta.len(), metadata_mtime_ns(meta))
}

fn metadata_mtime_ns(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|duration| u64::try_from(duration.as_nanos()).ok())
        .unwrap_or(0)
}

#[must_use]
pub fn file_stamp(path: &str) -> Option<FileStamp> {
    let meta = fs::metadata(path).ok()?;
    Some(FileStamp {
        identity: metadata_identity(&meta),
        size: meta.len(),
        mtime_ns: metadata_mtime_ns(&meta),
    })
}

fn encode_component(input: &str) -> String {
    use std::fmt::Write as _;

    let mut out = String::with_capacity(input.len());
    for &byte in input.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'~' | b'-') {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

fn decode_component(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if bytes[idx] == b'%' {
            let hi = hex_value(*bytes.get(idx + 1)?)?;
            let lo = hex_value(*bytes.get(idx + 2)?)?;
            out.push((hi << 4) | lo);
            idx += 3;
        } else {
            out.push(bytes[idx]);
            idx += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[must_use]
pub fn fingerprint_bytes(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

#[must_use]
pub fn fingerprint_prefix(path: &str, max_bytes: u64) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let limit = usize::try_from(max_bytes.min(FINGERPRINT_BYTES)).ok()?;
    let mut buffer = [0_u8; 256];
    let mut filled = 0;
    while filled < limit {
        let read = file.read(&mut buffer[filled..limit]).ok()?;
        if read == 0 {
            break;
        }
        filled += read;
    }
    Some(fingerprint_bytes(&buffer[..filled]))
}

fn read_byte_at(path: &str, position: u64) -> Option<u8> {
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(position)).ok()?;
    let mut byte = [0_u8; 1];
    match file.read(&mut byte).ok()? {
        1 => Some(byte[0]),
        _ => None,
    }
}

fn format_cost(cost: f64) -> String {
    if cost == 0.0 {
        "0".to_owned()
    } else {
        format!("{cost}")
    }
}

fn parse_cost(raw: &str) -> Option<f64> {
    if raw.is_empty() {
        return None;
    }
    let value = raw.parse::<f64>().ok()?;
    if value.is_finite() && value >= 0.0 {
        Some(value)
    } else {
        None
    }
}

fn encode_composite(fields: &[&str]) -> String {
    let mut out = String::new();
    for (idx, field) in fields.iter().enumerate() {
        if idx > 0 {
            out.push('|');
        }
        out.push_str(field);
    }
    out
}

#[must_use]
pub fn encode_checkpoint(checkpoint: &ScanCheckpoint) -> String {
    let mut fields: Vec<String> = vec![
        format!("v={CHECKPOINT_VERSION}"),
        format!("p={}", checkpoint.provider.as_str()),
        format!("id={}", encode_component(&checkpoint.identity)),
        format!("off={}", checkpoint.offset),
        format!("sz={}", checkpoint.file_size),
        format!("mt={}", checkpoint.mtime_ns),
        format!("fp={}", encode_component(&checkpoint.fingerprint)),
        format!("sid={}", encode_component(&checkpoint.session_id)),
    ];
    match &checkpoint.state {
        CheckpointState::Claude {
            fallback_seq,
            dedup,
        } => {
            fields.push(format!("fs={fallback_seq}"));
            let mut entries: Vec<_> = dedup.iter().collect();
            entries.sort_by(|left, right| left.0.cmp(right.0));
            for (key, entry) in entries {
                let key = encode_component(key);
                let model = encode_component(&entry.model);
                let hour = encode_component(&entry.hour);
                let cost = format_cost(entry.totals.cost_usd);
                fields.push(format!(
                    "d={}",
                    encode_composite(&[
                        &key,
                        &model,
                        &hour,
                        &entry.totals.input_tokens.to_string(),
                        &entry.totals.output_tokens.to_string(),
                        &entry.totals.cache_read_tokens.to_string(),
                        &entry.totals.cache_write_tokens.to_string(),
                        &cost,
                        &entry.totals.hourly_write_tokens.to_string(),
                    ])
                ));
            }
        }
        CheckpointState::Codex {
            current_model,
            prev,
            buckets,
        } => {
            fields.push(format!("cm={}", encode_component(current_model)));
            fields.push(format!("pi={}", prev.input));
            fields.push(format!("pc={}", prev.cached));
            fields.push(format!("px={}", prev.cache_write));
            fields.push(format!("po={}", prev.output));
            let mut entries: Vec<_> = buckets.iter().collect();
            entries.sort_by(|left, right| left.0.cmp(right.0));
            for ((model, hour), totals) in entries {
                let model = encode_component(model);
                let hour = encode_component(hour);
                let cost = format_cost(totals.cost_usd);
                fields.push(format!(
                    "b={}",
                    encode_composite(&[
                        &model,
                        &hour,
                        &totals.input_tokens.to_string(),
                        &totals.output_tokens.to_string(),
                        &totals.cache_read_tokens.to_string(),
                        &totals.cache_write_tokens.to_string(),
                        &cost,
                    ])
                ));
            }
        }
    }
    fields.join("&")
}

struct ParsedEntry {
    strings: Vec<String>,
    ints: [u64; 4],
    hourly_write_tokens: u64,
    cost_usd: f64,
}

fn parse_entry_fields(raw: &str, string_count: usize) -> Option<ParsedEntry> {
    let parts: Vec<&str> = raw.split('|').collect();
    if parts.len() != string_count + 5 && !(string_count == 3 && parts.len() == string_count + 6) {
        return None;
    }
    let mut strings = Vec::with_capacity(string_count);
    for idx in 0..string_count {
        strings.push(decode_component(parts.get(idx)?)?);
    }
    let mut ints = [0_u64; 4];
    for (slot, raw_part) in ints.iter_mut().zip(parts.iter().skip(string_count).take(4)) {
        *slot = raw_part.parse::<u64>().ok()?;
    }
    let cost_usd = parse_cost(parts.get(string_count + 4)?)?;
    let hourly_write_tokens = match parts.get(string_count + 5) {
        Some(value) => value.parse::<u64>().ok()?,
        None => 0,
    };
    Some(ParsedEntry {
        strings,
        ints,
        hourly_write_tokens,
        cost_usd,
    })
}

fn parse_claude_state(
    singles: &HashMap<&str, &str>,
    dedup_entries: Vec<ParsedEntry>,
) -> Option<CheckpointState> {
    let fallback_seq = singles.get("fs")?.parse::<u64>().ok()?;
    let mut dedup: HashMap<String, EntryState> = HashMap::new();
    for entry in dedup_entries {
        let key = entry.strings.first()?.clone();
        if dedup.contains_key(&key) {
            return None;
        }
        dedup.insert(
            key,
            EntryState {
                model: entry.strings.get(1)?.clone(),
                hour: entry.strings.get(2)?.clone(),
                totals: BucketTotals {
                    input_tokens: entry.ints[0],
                    output_tokens: entry.ints[1],
                    cache_read_tokens: entry.ints[2],
                    cache_write_tokens: entry.ints[3],
                    hourly_write_tokens: entry.hourly_write_tokens,
                    cost_usd: entry.cost_usd,
                },
            },
        );
    }
    Some(CheckpointState::Claude {
        fallback_seq,
        dedup,
    })
}

fn parse_codex_state(
    singles: &HashMap<&str, &str>,
    bucket_entries: Vec<ParsedEntry>,
) -> Option<CheckpointState> {
    let current_model = decode_component(singles.get("cm")?)?;
    let pi = singles.get("pi")?.parse::<u64>().ok()?;
    let pc = singles.get("pc")?.parse::<u64>().ok()?;
    let px = singles.get("px")?.parse::<u64>().ok()?;
    let po = singles.get("po")?.parse::<u64>().ok()?;
    let mut buckets: HashMap<(String, String), BucketTotals> = HashMap::new();
    for entry in bucket_entries {
        let model = entry.strings.first()?.clone();
        let hour = entry.strings.get(1)?.clone();
        let key = (model, hour);
        if buckets.contains_key(&key) {
            return None;
        }
        buckets.insert(
            key,
            BucketTotals {
                input_tokens: entry.ints[0],
                output_tokens: entry.ints[1],
                cache_read_tokens: entry.ints[2],
                cache_write_tokens: entry.ints[3],
                hourly_write_tokens: entry.hourly_write_tokens,
                cost_usd: entry.cost_usd,
            },
        );
    }
    Some(CheckpointState::Codex {
        current_model,
        prev: PrevCumulative {
            input: pi,
            cached: pc,
            cache_write: px,
            output: po,
        },
        buckets,
    })
}

#[must_use]
pub fn parse_checkpoint(raw: &str) -> Option<ScanCheckpoint> {
    if raw.is_empty() {
        return None;
    }
    let mut singles: HashMap<&str, &str> = HashMap::new();
    let mut dedup_entries: Vec<ParsedEntry> = Vec::new();
    let mut bucket_entries: Vec<ParsedEntry> = Vec::new();
    for pair in raw.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = pair.split_once('=')?;
        if key.is_empty() {
            return None;
        }
        if key == "d" || key == "b" {
            let parsed = parse_entry_fields(value, if key == "d" { 3 } else { 2 })?;
            if key == "d" {
                dedup_entries.push(parsed);
            } else {
                bucket_entries.push(parsed);
            }
            continue;
        }
        if singles.insert(key, value).is_some() {
            return None;
        }
    }
    if singles.get("v").copied() != Some(CHECKPOINT_VERSION) {
        return None;
    }
    let provider = ScanProvider::parse(singles.get("p")?)?;
    let identity = decode_component(singles.get("id")?)?;
    let fingerprint = decode_component(singles.get("fp")?)?;
    let session_id = decode_component(singles.get("sid")?)?;
    let offset = singles.get("off")?.parse::<u64>().ok()?;
    let file_size = singles.get("sz")?.parse::<u64>().ok()?;
    let mtime_ns = singles.get("mt")?.parse::<u64>().ok()?;

    let state = match provider {
        ScanProvider::Claude => parse_claude_state(&singles, dedup_entries)?,
        ScanProvider::Codex => parse_codex_state(&singles, bucket_entries)?,
    };

    Some(ScanCheckpoint {
        provider,
        identity,
        offset,
        file_size,
        mtime_ns,
        fingerprint,
        session_id,
        state,
    })
}

#[must_use]
pub fn validate_checkpoint(
    path: &str,
    provider: ScanProvider,
    raw: &str,
    stamp: &FileStamp,
) -> Option<ScanCheckpoint> {
    let checkpoint = parse_checkpoint(raw)?;
    if checkpoint.provider != provider || checkpoint.identity != stamp.identity {
        return None;
    }
    if checkpoint.offset > checkpoint.file_size {
        return None;
    }
    if stamp.size < checkpoint.offset || stamp.size < checkpoint.file_size {
        return None;
    }
    if stamp.size == checkpoint.file_size && stamp.mtime_ns != checkpoint.mtime_ns {
        return None;
    }
    if checkpoint.offset > 0 && read_byte_at(path, checkpoint.offset - 1)? != b'\n' {
        return None;
    }
    let prefix_len = checkpoint.offset.min(FINGERPRINT_BYTES);
    if fingerprint_prefix(path, prefix_len)? != checkpoint.fingerprint {
        return None;
    }
    Some(checkpoint)
}
