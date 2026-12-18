use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use scuttle_native::usage_checkpoint::parse_checkpoint;
use scuttle_native::usage_scan::{
    FileScanOutput, ScanJob, ScanProvider, format_scan_output_line, scan_single_job_incremental,
};

struct TempFile {
    path: PathBuf,
}

impl TempFile {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "scuttle-native-{name}-{}.jsonl",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        Self { path }
    }

    fn str(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn write(path: &Path, content: &str) {
    if let Err(error) = fs::write(path, content) {
        panic!("write failed: {error}");
    }
}

fn append(path: &Path, content: &str) {
    let Ok(mut file) = OpenOptions::new().append(true).open(path) else {
        panic!("open append failed");
    };
    if let Err(error) = file.write_all(content.as_bytes()) {
        panic!("append failed: {error}");
    }
}

fn scan(path: &TempFile, provider: ScanProvider, checkpoint: Option<&str>) -> FileScanOutput {
    scan_single_job_incremental(
        &ScanJob {
            provider,
            path: path.str(),
        },
        checkpoint,
    )
}

fn claude_line(id: &str, timestamp: &str, input: u64, output: u64) -> String {
    format!(
        r#"{{"type":"assistant","timestamp":"{timestamp}","sessionId":"sess-1","message":{{"id":"{id}","model":"claude-opus-5-5","usage":{{"input_tokens":{input},"output_tokens":{output},"cache_read_input_tokens":10,"cache_creation_input_tokens":5}}}}}}"#
    )
}

fn codex_count(input: u64, cached: u64, output: u64, timestamp: &str) -> String {
    format!(
        r#"{{"timestamp":"{timestamp}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{input},"cached_input_tokens":{cached},"cache_write_input_tokens":0,"output_tokens":{output}}}}}}}}}"#
    )
}

fn assert_same_usage(left: &FileScanOutput, right: &FileScanOutput) {
    assert_eq!(left.session_id, right.session_id);
    assert_eq!(left.buckets, right.buckets);
}

#[test]
fn claude_incremental_append_matches_full_rescan() {
    let file = TempFile::new("claude-incr");
    let content = format!(
        "{}\n{}\n",
        claude_line("m1", "2026-11-27T09:00:00.000Z", 100, 10),
        claude_line("m2", "2026-11-27T09:05:00.000Z", 50, 5)
    );
    write(&file.path, &content);
    let first = scan(&file, ScanProvider::Claude, None);
    let Some(checkpoint) = parse_checkpoint(&first.checkpoint) else {
        panic!("expected checkpoint");
    };
    assert_eq!(checkpoint.offset, content.len() as u64);

    let appended = format!(
        "{}\n{}\n",
        claude_line("m1", "2026-11-27T09:00:01.000Z", 100, 40),
        claude_line("m3", "2026-11-27T10:00:00.000Z", 7, 3)
    );
    append(&file.path, &appended);
    let incremental = scan(&file, ScanProvider::Claude, Some(&first.checkpoint));
    let full = scan(&file, ScanProvider::Claude, None);
    assert_same_usage(&incremental, &full);
    let Some(updated) = parse_checkpoint(&incremental.checkpoint) else {
        panic!("expected updated checkpoint");
    };
    assert_eq!(updated.offset, (content.len() + appended.len()) as u64);
    assert_eq!(updated.file_size, updated.offset);
}

#[test]
fn partial_lines_complete_incrementally_without_double_counting() {
    let file = TempFile::new("partial");
    let first_line = format!(
        "{}\n",
        claude_line("p1", "2026-11-27T09:00:00.000Z", 100, 10)
    );
    let second_line = claude_line("p2", "2026-11-27T10:00:00.000Z", 20, 2);
    let cut = second_line.len() / 2;
    write(&file.path, &format!("{first_line}{}", &second_line[..cut]));

    let first = scan(&file, ScanProvider::Claude, None);
    let Some(checkpoint) = parse_checkpoint(&first.checkpoint) else {
        panic!("expected checkpoint");
    };
    assert_eq!(checkpoint.offset, first_line.len() as u64);
    assert_eq!(first.buckets.len(), 1);
    assert_eq!(first.buckets[0].2.output_tokens, 10);

    append(&file.path, &format!("{}\n", &second_line[cut..]));
    let incremental = scan(&file, ScanProvider::Claude, Some(&first.checkpoint));
    let full = scan(&file, ScanProvider::Claude, None);
    assert_same_usage(&incremental, &full);
    let total_output: u64 = incremental
        .buckets
        .iter()
        .map(|(_, _, totals)| totals.output_tokens)
        .sum();
    assert_eq!(total_output, 12);
}

#[test]
fn invalid_checkpoints_fall_back_to_full_rescan() {
    let file = TempFile::new("invalid");
    write(
        &file.path,
        &format!(
            "{}\n{}\n",
            claude_line("a", "2026-11-27T09:00:00.000Z", 100, 10),
            claude_line("b", "2026-11-27T09:01:00.000Z", 50, 5)
        ),
    );
    let initial = scan(&file, ScanProvider::Claude, None);

    write(
        &file.path,
        &format!(
            "{}\n",
            claude_line("short", "2026-11-27T09:02:00.000Z", 1, 1)
        ),
    );
    let truncated = scan(&file, ScanProvider::Claude, Some(&initial.checkpoint));
    assert_same_usage(&truncated, &scan(&file, ScanProvider::Claude, None));

    write(
        &file.path,
        &format!(
            "{}\n{}\n{}\n",
            claude_line("x1", "2026-11-27T09:03:00.000Z", 7, 7),
            claude_line("x2", "2026-11-27T09:04:00.000Z", 8, 8),
            claude_line("x3", "2026-11-27T09:05:00.000Z", 9, 9)
        ),
    );
    let rewritten = scan(&file, ScanProvider::Claude, Some(&truncated.checkpoint));
    assert_same_usage(&rewritten, &scan(&file, ScanProvider::Claude, None));

    let rotated = TempFile::new("invalid-rotated");
    write(
        &rotated.path,
        &format!("{}\n", claude_line("r", "2026-11-27T09:06:00.000Z", 4, 2)),
    );
    let rotated_out = scan(&rotated, ScanProvider::Claude, Some(&rewritten.checkpoint));
    assert_same_usage(&rotated_out, &scan(&rotated, ScanProvider::Claude, None));

    for corrupt in [
        "garbage".to_owned(),
        rewritten.checkpoint.replace("v=1", "v=2"),
        format!("{}&d=broken", rewritten.checkpoint),
    ] {
        let fallback = scan(&file, ScanProvider::Claude, Some(&corrupt));
        assert_same_usage(&fallback, &scan(&file, ScanProvider::Claude, None));
    }
}

#[test]
fn codex_incremental_handles_resets_like_full_rescan() {
    let file = TempFile::new("codex-incr");
    let meta = r#"{"timestamp":"2026-11-27T10:00:00Z","type":"session_meta","payload":{"id":"codex-sess"}}"#;
    let turn = r#"{"timestamp":"2026-11-27T10:00:01Z","type":"turn_context","payload":{"model":"gpt-6.2-sol"}}"#;
    write(
        &file.path,
        &format!(
            "{meta}\n{turn}\n{}\n",
            codex_count(1000, 200, 50, "2026-11-27T10:00:05Z")
        ),
    );
    let first = scan(&file, ScanProvider::Codex, None);

    append(
        &file.path,
        &format!(
            "{}\n{}\n{}\n{}\n",
            codex_count(2500, 1400, 150, "2026-11-27T10:01:05Z"),
            codex_count(100, 20, 5, "2026-11-27T10:02:05Z"),
            codex_count(800, 50, 200, "2026-11-27T10:03:05Z"),
            codex_count(1200, 300, 260, "2026-11-27T10:04:05Z")
        ),
    );
    let incremental = scan(&file, ScanProvider::Codex, Some(&first.checkpoint));
    let full = scan(&file, ScanProvider::Codex, None);
    assert_same_usage(&incremental, &full);
    assert_eq!(incremental.session_id, "codex-sess");

    let line = format_scan_output_line(&incremental);
    assert!(line.contains("\"checkpoint\":"));
    assert!(line.contains("\"buckets\":["));
}
