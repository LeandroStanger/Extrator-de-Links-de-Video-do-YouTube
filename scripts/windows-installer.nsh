!macro customInstall
  File /oname=$PLUGINSDIR\install-windows-vc-runtime.ps1 "${PROJECT_DIR}\scripts\install-windows-vc-runtime.ps1"
  ExecShellWait "runas" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $\"$PLUGINSDIR\install-windows-vc-runtime.ps1$\""
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "Microsoft Visual C++ Redistributable could not be installed. The application cannot start without it."
    Abort
  ${EndIf}
!macroend
