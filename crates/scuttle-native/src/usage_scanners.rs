use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

use crate::json_cursor::{
    contains_subslice, find_object_field, parse_json_f64, parse_json_str, parse_json_u64,
};
use crate::usage_checkpoint::{
    CheckpointState, EntryState, FINGERPRINT_BYTES, FileStamp, PrevCumulative, ScanCheckpoint,
    encode_checkpoint, file_stamp, fingerprint_bytes, fingerprint_prefix,
};
use crate::usage_scan::{BucketTotals, FileScanOutput, ScanProvider};

fn bucket_hour_from_iso(ts: &str) -> Option<String> {
    let bytes = ts.as_bytes();
    if bytes.len() < 13 || bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' {
        return None;
    }
    Some(ts[..13].to_owned())
}

fn fallback_session_id(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .map_or_else(|| path.to_owned(), ToOwned::to_owned)
}

fn is_non_assistant_claude_prefix(buf: &[u8]) -> bool {
    let prefix_len = buf.len().min(768);
    let head = &buf[..prefix_len];
    if contains_subslice(head, b"\"type\":\"assistant\"") {
        return false;
    }
    contains_subslice(head, b"\"type\":\"user\"")
        || contains_subslice(head, b"\"type\":\"progress\"")
        || contains_subslice(head, b"\"type\":\"file-history-snapshot\"")
        || contains_subslice(head, b"\"type\":\"queue-operation\"")
}

fn parse_claude_line(
    buf: &[u8],
    session_id: &mut String,
    fallback_seq: &mut u64,
) -> Option<(String, EntryState)> {
    if is_non_assistant_claude_prefix(buf) || !contains_subslice(buf, b"\"usage\"") {
        return None;
    }
    let msg_slice = find_object_field(buf, "message")?;
    let usage_slice = find_object_field(msg_slice, "usage")?;
    let model = find_object_field(msg_slice, "model").and_then(parse_json_str)?;
    if model.is_empty() || model == "<synthetic>" {
        return None;
    }
    let hour = find_object_field(buf, "timestamp")
        .and_then(parse_json_str)
        .and_then(|ts| bucket_hour_from_iso(&ts))?;
    if let Some(sid) = find_object_field(buf, "sessionId").and_then(parse_json_str)
        && !sid.is_empty()
    {
        *session_id = sid;
    }

    let input_tokens = find_object_field(usage_slice, "input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let output_tokens = find_object_field(usage_slice, "output_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let cache_read_tokens = find_object_field(usage_slice, "cache_read_input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let writes = find_object_field(usage_slice, "cache_creation");
    let count = |key| {
        writes
            .and_then(|v| find_object_field(v, key))
            .and_then(parse_json_u64)
    };
    let one_hour = count("ephemeral_1h_input_tokens");
    let short = count("ephemeral_5m_input_tokens");
    let cache_write_tokens = find_object_field(usage_slice, "cache_creation_input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or_else(|| {
            one_hour
                .unwrap_or_default()
                .saturating_add(short.unwrap_or_default())
        });
    let hourly_write_tokens = one_hour
        .or_else(|| short.map(|n| cache_write_tokens.saturating_sub(n)))
        .unwrap_or_default()
        .min(cache_write_tokens);
    if input_tokens == 0 && output_tokens == 0 && cache_read_tokens == 0 && cache_write_tokens == 0
    {
        return None;
    }
    let cost_usd = find_object_field(buf, "costUSD")
        .and_then(parse_json_f64)
        .unwrap_or(0.0);

    let key = find_object_field(msg_slice, "id")
        .and_then(parse_json_str)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            find_object_field(buf, "requestId")
                .and_then(parse_json_str)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| {
            *fallback_seq += 1;
            format!("seq:{}", *fallback_seq)
        });

    Some((
        key,
        EntryState {
            model,
            hour,
            totals: BucketTotals {
                input_tokens,
                output_tokens,
                cache_read_tokens,
                cache_write_tokens,
                hourly_write_tokens,
                cost_usd,
            },
        },
    ))
}

fn process_codex_line(
    buf: &[u8],
    session_id: &mut String,
    current_model: &mut String,
    prev: &mut PrevCumulative,
    buckets: &mut HashMap<(String, String), BucketTotals>,
) {
    if contains_subslice(buf, b"\"session_meta\"") {
        if let Some(payload) = find_object_field(buf, "payload")
            && let Some(sid) = find_object_field(payload, "id").and_then(parse_json_str)
            && !sid.is_empty()
        {
            *session_id = sid;
        }
        return;
    }
    if contains_subslice(buf, b"\"turn_context\"") {
        if let Some(payload) = find_object_field(buf, "payload")
            && let Some(model) = find_object_field(payload, "model").and_then(parse_json_str)
            && !model.is_empty()
        {
            *current_model = model;
        }
        return;
    }
    if !contains_subslice(buf, b"\"token_count\"") {
        return;
    }
    let Some(payload) = find_object_field(buf, "payload") else {
        return;
    };
    let Some(info) = find_object_field(payload, "info") else {
        return;
    };
    let Some(total) = find_object_field(info, "total_token_usage") else {
        return;
    };
    let Some(hour) = find_object_field(buf, "timestamp")
        .and_then(parse_json_str)
        .and_then(|ts| bucket_hour_from_iso(&ts))
    else {
        return;
    };

    let tot_in = find_object_field(total, "input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let tot_cached = find_object_field(total, "cached_input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let tot_cw = find_object_field(total, "cache_write_input_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);
    let tot_out = find_object_field(total, "output_tokens")
        .and_then(parse_json_u64)
        .unwrap_or(0);

    if tot_in <= prev.input
        && tot_cached <= prev.cached
        && tot_cw <= prev.cache_write
        && tot_out <= prev.output
    {
        return;
    }

    let delta_raw_in = tot_in.saturating_sub(prev.input);
    let delta_cached = tot_cached.saturating_sub(prev.cached);
    let delta_cw = tot_cw.saturating_sub(prev.cache_write);
    let delta_out = tot_out.saturating_sub(prev.output);
    *prev = PrevCumulative {
        input: tot_in,
        cached: tot_cached,
        cache_write: tot_cw,
        output: tot_out,
    };

    let delta_uncached_in = delta_raw_in.saturating_sub(delta_cached);
    let agg = buckets.entry((current_model.clone(), hour)).or_default();
    agg.input_tokens = agg.input_tokens.saturating_add(delta_uncached_in);
    agg.output_tokens = agg.output_tokens.saturating_add(delta_out);
    agg.cache_read_tokens = agg.cache_read_tokens.saturating_add(delta_cached);
    agg.cache_write_tokens = agg.cache_write_tokens.saturating_add(delta_cw);
}

fn read_appended_lines<F: FnMut(&[u8])>(path: &str, start_offset: u64, mut on_line: F) -> u64 {
    let Ok(mut file) = File::open(path) else {
        return start_offset;
    };
    if file.seek(SeekFrom::Start(start_offset)).is_err() {
        return start_offset;
    }
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut buffer: Vec<u8> = Vec::with_capacity(8192);
    let mut offset = start_offset;
    let mut position = start_offset;
    loop {
        buffer.clear();
        let Ok(read) = reader.read_until(b'\n', &mut buffer) else {
            break;
        };
        if read == 0 {
            break;
        }
        position = position.saturating_add(u64::try_from(read).unwrap_or(u64::MAX));
        if buffer.last() != Some(&b'\n') {
            break;
        }
        on_line(&buffer);
        offset = position;
    }
    offset
}

fn finalize_output(
    path: &str,
    provider: ScanProvider,
    session_id: String,
    buckets: Vec<(String, String, BucketTotals)>,
    offset: u64,
    state: CheckpointState,
) -> FileScanOutput {
    let stamp = file_stamp(path).unwrap_or(FileStamp {
        identity: String::new(),
        size: 0,
        mtime_ns: 0,
    });
    let fingerprint = fingerprint_prefix(path, offset.min(FINGERPRINT_BYTES))
        .unwrap_or_else(|| fingerprint_bytes(&[]));
    let checkpoint = encode_checkpoint(&ScanCheckpoint {
        provider,
        identity: stamp.identity,
        offset,
        file_size: stamp.size,
        mtime_ns: stamp.mtime_ns,
        fingerprint,
        session_id: session_id.clone(),
        state,
    });
    FileScanOutput {
        path: path.to_owned(),
        provider,
        session_id,
        buckets,
        checkpoint,
    }
}

fn sort_buckets(buckets: &mut [(String, String, BucketTotals)]) {
    buckets.sort_by(|left, right| {
        (left.0.as_str(), left.1.as_str()).cmp(&(right.0.as_str(), right.1.as_str()))
    });
}

fn is_unchanged(checkpoint: &ScanCheckpoint, stamp: Option<&FileStamp>) -> bool {
    stamp.is_some_and(|stamp| {
        stamp.size == checkpoint.file_size && stamp.mtime_ns == checkpoint.mtime_ns
    })
}

#[must_use]
pub fn scan_claude_file(
    path: &str,
    checkpoint: Option<&ScanCheckpoint>,
    initial_stamp: Option<&FileStamp>,
) -> FileScanOutput {
    let fallback_sid = fallback_session_id(path);
    let mut session_id = fallback_sid.clone();
    let mut dedup: HashMap<String, EntryState> = HashMap::new();
    let mut fallback_seq = 0_u64;
    let mut offset = 0_u64;
    let mut unchanged = false;
    if let Some(cp) = checkpoint
        && let CheckpointState::Claude {
            fallback_seq: saved_seq,
            dedup: saved_dedup,
        } = &cp.state
    {
        if !cp.session_id.is_empty() {
            session_id.clone_from(&cp.session_id);
        }
        fallback_seq = *saved_seq;
        dedup.clone_from(saved_dedup);
        offset = cp.offset;
        unchanged = is_unchanged(cp, initial_stamp);
    }

    if !unchanged {
        offset = read_appended_lines(path, offset, |buf| {
            if let Some((key, entry)) = parse_claude_line(buf, &mut session_id, &mut fallback_seq) {
                dedup.insert(key, entry);
            }
        });
    }

    let mut keys: Vec<&String> = dedup.keys().collect();
    keys.sort();
    let mut grouped: HashMap<(String, String), BucketTotals> = HashMap::new();
    for key in keys {
        let entry = &dedup[key];
        let agg = grouped
            .entry((entry.model.clone(), entry.hour.clone()))
            .or_default();
        agg.input_tokens = agg.input_tokens.saturating_add(entry.totals.input_tokens);
        agg.output_tokens = agg.output_tokens.saturating_add(entry.totals.output_tokens);
        agg.cache_read_tokens = agg
            .cache_read_tokens
            .saturating_add(entry.totals.cache_read_tokens);
        agg.cache_write_tokens = agg
            .cache_write_tokens
            .saturating_add(entry.totals.cache_write_tokens);
        agg.hourly_write_tokens = agg
            .hourly_write_tokens
            .saturating_add(entry.totals.hourly_write_tokens);
        agg.cost_usd += entry.totals.cost_usd;
    }
    let mut buckets: Vec<(String, String, BucketTotals)> = grouped
        .into_iter()
        .map(|((model, hour), totals)| (model, hour, totals))
        .collect();
    sort_buckets(&mut buckets);
    finalize_output(
        path,
        ScanProvider::Claude,
        session_id,
        buckets,
        offset,
        CheckpointState::Claude {
            fallback_seq,
            dedup,
        },
    )
}

#[must_use]
pub fn scan_codex_file(
    path: &str,
    checkpoint: Option<&ScanCheckpoint>,
    initial_stamp: Option<&FileStamp>,
) -> FileScanOutput {
    let mut session_id = fallback_session_id(path);
    let mut current_model = String::from("codex");
    let mut prev = PrevCumulative::default();
    let mut buckets: HashMap<(String, String), BucketTotals> = HashMap::new();
    let mut offset = 0_u64;
    let mut unchanged = false;
    if let Some(cp) = checkpoint
        && let CheckpointState::Codex {
            current_model: saved_model,
            prev: saved_prev,
            buckets: saved_buckets,
        } = &cp.state
    {
        if !cp.session_id.is_empty() {
            session_id.clone_from(&cp.session_id);
        }
        current_model.clone_from(saved_model);
        prev = *saved_prev;
        buckets.clone_from(saved_buckets);
        offset = cp.offset;
        unchanged = is_unchanged(cp, initial_stamp);
    }

    if !unchanged {
        offset = read_appended_lines(path, offset, |buf| {
            process_codex_line(
                buf,
                &mut session_id,
                &mut current_model,
                &mut prev,
                &mut buckets,
            );
        });
    }

    let mut out_buckets: Vec<(String, String, BucketTotals)> = buckets
        .iter()
        .map(|((model, hour), totals)| (model.clone(), hour.clone(), totals.clone()))
        .collect();
    sort_buckets(&mut out_buckets);
    finalize_output(
        path,
        ScanProvider::Codex,
        session_id,
        out_buckets,
        offset,
        CheckpointState::Codex {
            current_model,
            prev,
            buckets,
        },
    )
}
