use std::fmt::Write as _;
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::json_cursor::escape_json_str;
use crate::usage_checkpoint::{file_stamp, validate_checkpoint};
use crate::usage_scanners::{scan_claude_file, scan_codex_file};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScanProvider {
    Claude,
    Codex,
}

impl ScanProvider {
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "claude" => Some(Self::Claude),
            "codex" => Some(Self::Codex),
            _ => None,
        }
    }

    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ScanJob {
    pub provider: ScanProvider,
    pub path: String,
}

#[derive(Debug, Clone)]
pub struct ScanRequest {
    pub job: ScanJob,
    pub checkpoint: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct BucketTotals {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub hourly_write_tokens: u64,
    pub cost_usd: f64,
}

#[derive(Debug, Clone)]
pub struct FileScanOutput {
    pub path: String,
    pub provider: ScanProvider,
    pub session_id: String,
    pub buckets: Vec<(String, String, BucketTotals)>,
    pub checkpoint: String,
}

#[must_use]
pub fn scan_single_job_incremental(job: &ScanJob, checkpoint: Option<&str>) -> FileScanOutput {
    let initial_stamp = file_stamp(&job.path);
    let valid = match (checkpoint, initial_stamp.as_ref()) {
        (Some(raw), Some(stamp)) => validate_checkpoint(&job.path, job.provider, raw, stamp),
        _ => None,
    };
    match job.provider {
        ScanProvider::Claude => scan_claude_file(&job.path, valid.as_ref(), initial_stamp.as_ref()),
        ScanProvider::Codex => scan_codex_file(&job.path, valid.as_ref(), initial_stamp.as_ref()),
    }
}

#[must_use]
pub fn scan_single_job(job: &ScanJob) -> FileScanOutput {
    scan_single_job_incremental(job, None)
}

#[must_use]
pub fn scan_usage_jobs_with_checkpoints(requests: &[ScanRequest]) -> Vec<FileScanOutput> {
    if requests.is_empty() {
        return Vec::new();
    }
    let worker_count = std::thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .unwrap_or(4)
        .clamp(1, 16)
        .min(requests.len());

    let next_idx = AtomicUsize::new(0);
    let mut results: Vec<Vec<FileScanOutput>> = Vec::with_capacity(worker_count);

    std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(worker_count);
        for _ in 0..worker_count {
            handles.push(scope.spawn(|| {
                let mut local = Vec::new();
                loop {
                    let idx = next_idx.fetch_add(1, Ordering::Relaxed);
                    let Some(request) = requests.get(idx) else {
                        break;
                    };
                    local.push(scan_single_job_incremental(
                        &request.job,
                        request.checkpoint.as_deref(),
                    ));
                }
                local
            }));
        }
        for handle in handles {
            if let Ok(part) = handle.join() {
                results.push(part);
            }
        }
    });

    results.into_iter().flatten().collect()
}

#[must_use]
pub fn scan_usage_jobs(jobs: &[ScanJob]) -> Vec<FileScanOutput> {
    let requests: Vec<ScanRequest> = jobs
        .iter()
        .map(|job| ScanRequest {
            job: job.clone(),
            checkpoint: None,
        })
        .collect();
    scan_usage_jobs_with_checkpoints(&requests)
}

#[must_use]
pub fn format_scan_output_line(out: &FileScanOutput) -> String {
    let mut line = String::with_capacity(256);
    line.push_str("{\"path\":");
    line.push_str(&escape_json_str(&out.path));
    line.push_str(",\"provider\":");
    line.push_str(&escape_json_str(out.provider.as_str()));
    line.push_str(",\"sessionId\":");
    line.push_str(&escape_json_str(&out.session_id));
    line.push_str(",\"checkpoint\":");
    line.push_str(&escape_json_str(&out.checkpoint));
    line.push_str(",\"buckets\":[");
    for (idx, (model, hour, t)) in out.buckets.iter().enumerate() {
        if idx > 0 {
            line.push(',');
        }
        let _ = write!(
            line,
            "{{\"model\":{},\"hour\":{},\"in\":{},\"out\":{},\"cr\":{},\"cw\":{},\"cw1h\":{},\"cost\":{:.6}}}",
            escape_json_str(model),
            escape_json_str(hour),
            t.input_tokens,
            t.output_tokens,
            t.cache_read_tokens,
            t.cache_write_tokens,
            t.hourly_write_tokens,
            t.cost_usd
        );
    }
    line.push_str("]}");
    line
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;

    fn claude_job(path: &str) -> ScanJob {
        ScanJob {
            provider: ScanProvider::Claude,
            path: path.to_owned(),
        }
    }

    fn codex_job(path: &str) -> ScanJob {
        ScanJob {
            provider: ScanProvider::Codex,
            path: path.to_owned(),
        }
    }

    #[test]
    fn deduplicates_claude_streaming_snapshots() {
        let dir = std::env::temp_dir();
        let file_path = dir.join(format!("scuttle-test-claude-{}.jsonl", std::process::id()));
        {
            let Ok(mut f) = File::create(&file_path) else {
                panic!("create temp file");
            };
            let _ = writeln!(
                f,
                r#"{{"type":"assistant","timestamp":"2026-11-27T09:10:00.000Z","sessionId":"sess-1","message":{{"id":"msg-1","model":"claude-opus-5-5","usage":{{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":50}}}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"type":"assistant","timestamp":"2026-11-27T09:10:02.000Z","sessionId":"sess-1","message":{{"id":"msg-1","model":"claude-opus-5-5","usage":{{"input_tokens":10,"output_tokens":200,"cache_read_input_tokens":100,"cache_creation":{{"ephemeral_1h_input_tokens":40}},"cache_creation_input_tokens":50}}}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"type":"assistant","timestamp":"2026-11-27T09:11:00.000Z","sessionId":"sess-1","message":{{"id":"msg-2","model":"claude-opus-5-5","usage":{{"input_tokens":5,"output_tokens":25,"cache_read_input_tokens":300,"cache_creation_input_tokens":0}}}}}}"#
            );
        }

        let out = scan_single_job(&claude_job(&file_path.to_string_lossy()));
        let _ = std::fs::remove_file(&file_path);

        assert_eq!(out.session_id, "sess-1");
        assert_eq!(out.buckets.len(), 1);
        let (model, hour, totals) = &out.buckets[0];
        assert_eq!(model, "claude-opus-5-5");
        assert_eq!(hour, "2026-11-27T09");
        assert_eq!(totals.input_tokens, 15);
        assert_eq!(totals.output_tokens, 225);
        assert_eq!(totals.cache_read_tokens, 400);
        assert_eq!(totals.cache_write_tokens, 50);
        assert_eq!(totals.hourly_write_tokens, 40);
    }

    #[test]
    fn computes_codex_deltas_without_double_counting() {
        let dir = std::env::temp_dir();
        let file_path = dir.join(format!("scuttle-test-codex-{}.jsonl", std::process::id()));
        {
            let Ok(mut f) = File::create(&file_path) else {
                panic!("create temp file");
            };
            let _ = writeln!(
                f,
                r#"{{"timestamp":"2026-11-27T10:00:00Z","type":"session_meta","payload":{{"id":"codex-sess-1"}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"timestamp":"2026-11-27T10:00:01Z","type":"turn_context","payload":{{"model":"gpt-6.2-sol"}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"timestamp":"2026-11-27T10:00:05Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":1000,"cached_input_tokens":200,"cache_write_input_tokens":0,"output_tokens":50}}}}}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"timestamp":"2026-11-27T10:00:06Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":1000,"cached_input_tokens":200,"cache_write_input_tokens":0,"output_tokens":50}}}}}}}}"#
            );
            let _ = writeln!(
                f,
                r#"{{"timestamp":"2026-11-27T10:01:05Z","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":2500,"cached_input_tokens":1400,"cache_write_input_tokens":0,"output_tokens":150}}}}}}}}"#
            );
        }

        let out = scan_single_job(&codex_job(&file_path.to_string_lossy()));
        let _ = std::fs::remove_file(&file_path);

        assert_eq!(out.session_id, "codex-sess-1");
        assert_eq!(out.buckets.len(), 1);
        let (model, hour, totals) = &out.buckets[0];
        assert_eq!(model, "gpt-6.2-sol");
        assert_eq!(hour, "2026-11-27T10");
        assert_eq!(totals.input_tokens, 1100);
        assert_eq!(totals.cache_read_tokens, 1400);
        assert_eq!(totals.output_tokens, 150);
    }
}
