; An upgrade cannot overwrite a running sidecar, so stop any Bun server left behind first.
!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToLog 'taskkill /F /IM scuttle-bun.exe'
  Pop $0
!macroend
