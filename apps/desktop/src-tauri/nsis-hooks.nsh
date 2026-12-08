; An upgrade cannot overwrite a running sidecar, so stop only the Bun server inside this install folder.
!macro NSIS_HOOK_PREINSTALL
  System::Call 'kernel32::SetEnvironmentVariable(t "SCUTTLE_INSTDIR", t "$INSTDIR")'
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "$$root = [IO.Path]::GetFullPath($$env:SCUTTLE_INSTDIR).TrimEnd([char]92) + [char]92; Get-CimInstance Win32_Process | Where-Object { $$_.Name -ieq $\"scuttle-bun.exe$\" -and $$_.ExecutablePath -and [IO.Path]::GetFullPath($$_.ExecutablePath).StartsWith($$root, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
  Pop $0
!macroend
