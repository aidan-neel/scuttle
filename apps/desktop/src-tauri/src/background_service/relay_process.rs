use std::fmt::Display;
use std::io;
use std::mem::ManuallyDrop;
use std::path::Path;
use std::process::{Child, Command};

use win32job::{ExtendedLimitInfo, Job};
use winsafe::guard::CloseHandleGuard;
use winsafe::{HPROCESS, co};

const EXIT_CODE: u32 = 1;
const EXIT_TIMEOUT_MS: u32 = 5_000;

/// Ends the relay when the supervisor dies, however it dies.
///
/// The supervisor is in the job too, so closing the handle would end it. Only its exit may do that.
pub struct RelayJob(ManuallyDrop<Job>);

impl RelayJob {
    /// Puts this process in a new job. Windows then creates the relay inside it, which leaves no
    /// moment when the relay runs outside the job.
    pub fn enter() -> io::Result<Self> {
        let mut limits = ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();

        let job = Job::create_with_limit_info(&limits).map_err(io::Error::other)?;
        job.assign_current_process().map_err(io::Error::other)?;
        Ok(Self(ManuallyDrop::new(job)))
    }

    pub fn spawn(&self, command: &mut Command) -> io::Result<Child> {
        let mut limits = ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();
        self.0
            .set_extended_limit_info(&limits)
            .map_err(io::Error::other)?;
        let mut child = command.spawn()?;

        // The server manages its own children, and some must outlive it, so they stay out.
        limits.limit_silent_breakaway_ok();
        if let Err(error) = self.0.set_extended_limit_info(&limits) {
            child.kill()?;
            child.wait()?;
            return Err(io::Error::other(error));
        }

        Ok(child)
    }
}

/// A process that may be the relay. Windows cannot give its pid to another process while this
/// handle is open, so checks made after opening it still hold when it is ended.
pub struct RelayProcess {
    pid: u32,
    handle: CloseHandleGuard<HPROCESS>,
}

impl RelayProcess {
    /// Returns `None` if no process has this pid.
    pub fn open(pid: u32) -> Result<Option<Self>, String> {
        let access = co::PROCESS::QUERY_LIMITED_INFORMATION
            | co::PROCESS::TERMINATE
            | co::PROCESS::SYNCHRONIZE;
        match HPROCESS::OpenProcess(access, false, pid) {
            Ok(handle) => Ok(Some(Self { pid, handle })),
            Err(co::ERROR::INVALID_PARAMETER) => Ok(None),
            Err(error) => Err(failure(pid, &error)),
        }
    }

    pub fn failure(&self, reason: &dyn Display) -> String {
        failure(self.pid, reason)
    }

    pub fn require_program(&self, program: &Path) -> Result<(), String> {
        let image = self
            .handle
            .QueryFullProcessImageName(co::PROCESS_NAME::WIN32)
            .map_err(|e| self.failure(&e))?;
        let running = Path::new(&image)
            .canonicalize()
            .map_err(|e| self.failure(&e))?;
        let expected = program.canonicalize().map_err(|e| self.failure(&e))?;
        if running != expected {
            return Err(self.failure(&format!("it runs {image}, not Scuttle.")));
        }

        Ok(())
    }

    pub fn exits_within(&self, milliseconds: u32) -> Result<bool, String> {
        self.handle
            .WaitForSingleObject(Some(milliseconds))
            .map(|result| result == co::WAIT::OBJECT_0)
            .map_err(|e| self.failure(&e))
    }

    /// Returns `Ok` only once the process has exited.
    pub fn terminate(&self) -> Result<(), String> {
        // Windows also refuses this when the process is already exiting, so the wait decides.
        let requested = self.handle.TerminateProcess(EXIT_CODE);
        if self.exits_within(EXIT_TIMEOUT_MS)? {
            return Ok(());
        }

        requested.map_err(|e| self.failure(&e))?;
        Err(self.failure(&"it did not exit in time."))
    }
}

fn failure(pid: u32, reason: &dyn Display) -> String {
    format!("Could not stop the background service (process {pid}): {reason}")
}
