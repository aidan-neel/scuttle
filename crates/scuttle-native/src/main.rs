use std::io::{self, BufRead, BufWriter, Write};
use std::process::ExitCode;

use scuttle_native::usage_scan::{
    ScanJob, ScanProvider, ScanRequest, format_scan_output_line, scan_usage_jobs_with_checkpoints,
};
use scuttle_native::{collect_host_snapshot, format_snapshot_json};

fn run_scan_usage() -> ExitCode {
    let stdin = io::stdin();
    let mut requests = Vec::new();
    for line in stdin.lock().lines() {
        let Ok(raw) = line else {
            break;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(3, '\t');
        let Some(provider_raw) = parts.next() else {
            continue;
        };
        let Some(path_raw) = parts.next() else {
            continue;
        };
        let checkpoint = parts
            .next()
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned);
        if let Some(provider) = ScanProvider::parse(provider_raw) {
            requests.push(ScanRequest {
                job: ScanJob {
                    provider,
                    path: path_raw.to_owned(),
                },
                checkpoint,
            });
        }
    }

    let outputs = scan_usage_jobs_with_checkpoints(&requests);
    let stdout = io::stdout();
    let mut out = BufWriter::new(stdout.lock());
    for item in &outputs {
        if writeln!(out, "{}", format_scan_output_line(item)).is_err() {
            return ExitCode::FAILURE;
        }
    }
    if out.flush().is_err() {
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    if let Some(cmd) = args.next() {
        if cmd == "scan-usage" {
            return run_scan_usage();
        }
        eprintln!("unknown subcommand: {cmd}");
        return ExitCode::FAILURE;
    }

    match collect_host_snapshot() {
        Ok(snapshot) => {
            println!("{}", format_snapshot_json(&snapshot));
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}
