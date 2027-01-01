Unicode true
RequestExecutionLevel user
ManifestDPIAware true
Name "Tavern Born Setup"
OutFile "${OUTPUT_FILE}"
AutoCloseWindow true
ShowInstDetails nevershow
SetCompressor /SOLID lzma

!include "LogicLib.nsh"
!include "StrFunc.nsh"
!include "FileFunc.nsh"
${StrCase}

Var Workspace
Var WorkspaceHandle
Var ExpectedDacl
Var ReceiverResult
Var StandardSetup

Page instfiles

Section
  GetFullPathName $0 "$LOCALAPPDATA"
  StrCpy $1 $0 2 1
  ${If} $1 != ":\"
    Goto failed
  ${EndIf}
  workspace_ancestors:
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r1'
  IntOp $2 $1 & 0x410
  ${If} $2 <> 0x10
    Goto failed
  ${EndIf}
  StrLen $1 $0
  ${If} $1 > 3
    ${GetParent} "$0" $0
    StrLen $1 $0
    ${If} $1 == 2
      StrCpy $0 "$0\"
    ${EndIf}
    Goto workspace_ancestors
  ${EndIf}

  System::Call 'ole32::CoCreateGuid(g .r0) i .r1'
  ${If} $1 != 0
    Goto failed
  ${EndIf}
  StrCpy $0 $0 36 1
  ${StrCase} $0 $0 "L"
  StrCpy $Workspace "$LOCALAPPDATA\Tavern Born Setup $0"
  System::Call 'advapi32::ConvertStringSecurityDescriptorToSecurityDescriptorW(w "D:P(A;OICI;FA;;;OW)(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", i 1, *p .r1, p 0) i .r2'
  ${If} $2 == 0
    Goto failed
  ${EndIf}
  System::Call 'advapi32::ConvertSecurityDescriptorToStringSecurityDescriptorW(p r1, i 1, i 4, *p .r5, p 0) i .r6'
  ${If} $6 == 0
    System::Call 'kernel32::LocalFree(p r1)'
    Goto failed
  ${EndIf}
  StrCpy $ExpectedDacl $5
  ; This Unicode NSIS wrapper is x86. SECURITY_ATTRIBUTES is 12 bytes.
  System::Call '*(i 12, p r1, i 0) p .r3'
  System::Call 'kernel32::CreateDirectoryW(w "$Workspace", p r3) i .r4'
  System::Free $3
  System::Call 'kernel32::LocalFree(p r1)'
  ${If} $4 == 0
    System::Call 'kernel32::LocalFree(p "$ExpectedDacl")'
    Goto failed
  ${EndIf}
  Call PinWorkspace
  Pop $1
  System::Call 'kernel32::LocalFree(p "$ExpectedDacl")'
  ${If} $1 != 1
    Goto failed
  ${EndIf}

  SetOutPath "$Workspace"
  ClearErrors
  !include "${PAYLOAD_FILE}"
  ${If} ${Errors}
    Goto cleanup_failed
  ${EndIf}

  StrCpy $StandardSetup ""
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $StandardSetup " --tauri-update"
    Goto start_receiver
  ${EndIf}
  ClearErrors
  ${GetOptions} $0 "--updated" $1
  ${If} ${Errors}
    IfSilent standard_silent standard_interactive
    standard_silent:
      StrCpy $StandardSetup " --silent-standard-setup"
      Goto start_receiver
    standard_interactive:
      StrCpy $StandardSetup " --standard-setup"
  ${EndIf}
  start_receiver:
  SetOutPath "$Workspace"
  nsExec::ExecToStack /TIMEOUT=1500000 '"$Workspace\Tavern-Born.exe" --install-electron-setup-replacement ${PAYLOAD_DIGEST} ${PRODUCT_VERSION}$StandardSetup'
  Pop $ReceiverResult
  Pop $0
  ${If} $ReceiverResult != "0"
    Goto cleanup_failed
  ${EndIf}

  Call CleanupWorkspace
  SetErrorLevel 0
  Goto finished

  cleanup_failed:
  Call CleanupWorkspace
  failed:
  MessageBox MB_OK|MB_ICONSTOP "Tavern Born could not finish Setup. Close Tavern Born and try again. If you are updating, keep the existing installation and backup files for recovery."
  SetErrorLevel 1
  finished:
SectionEnd

Function CleanupWorkspace
  SetOutPath "$TEMP"
  !include "${CLEANUP_FILE}"
  System::Call 'kernel32::CloseHandle(p "$WorkspaceHandle")'
  RMDir "$Workspace"
FunctionEnd

Function PinWorkspace
  ; Open the directory itself and withhold delete sharing through cleanup.
  System::Call 'kernel32::CreateFileW(w "$Workspace", i 0x20081, i 3, p 0, i 3, i 0x02200000, p 0) p .r0'
  ${If} $0 == -1
    Push 0
    Return
  ${EndIf}
  StrCpy $WorkspaceHandle $0
  System::Alloc 52
  Pop $1
  System::Call 'kernel32::GetFileInformationByHandle(p r0, p r1) i .r2'
  System::Call '*$1(i .r3)'
  System::Free $1
  IntOp $3 $3 & 0x410
  ${If} $2 == 0
  ${OrIf} $3 <> 0x10
    Goto invalid_workspace
  ${EndIf}
  System::Call 'advapi32::GetSecurityInfo(p r0, i 1, i 5, *p .r1, p 0, p 0, p 0, *p .r2) i .r3'
  ${If} $3 != 0
    Goto invalid_workspace
  ${EndIf}
  ; Compare the access entries. The OS can add inheritance bookkeeping flags.
  System::Call 'advapi32::GetSecurityDescriptorControl(p r2, *i .r4, *i .r5) i .r6'
  IntOp $4 $4 & 0x1000
  ${If} $6 == 0
  ${OrIf} $4 == 0
    System::Call 'kernel32::LocalFree(p r2)'
    Goto invalid_workspace
  ${EndIf}
  System::Call 'advapi32::ConvertSecurityDescriptorToStringSecurityDescriptorW(p r2, i 1, i 4, *p .r3, p 0) i .r6'
  ${If} $6 == 0
    System::Call 'kernel32::LocalFree(p r2)'
    Goto invalid_workspace
  ${EndIf}
  System::Call 'shlwapi::StrChrW(p "$ExpectedDacl", i 40) p .r4'
  System::Call 'shlwapi::StrChrW(p r3, i 40) p .r5'
  ${If} $4 == 0
  ${OrIf} $5 == 0
    System::Call 'kernel32::LocalFree(p r3)'
    System::Call 'kernel32::LocalFree(p r2)'
    Goto invalid_workspace
  ${EndIf}
  System::Call 'kernel32::lstrcmpW(p r4, p r5) i .r6'
  System::Call 'kernel32::LocalFree(p r3)'
  ${If} $6 != 0
    System::Call 'kernel32::LocalFree(p r2)'
    Goto invalid_workspace
  ${EndIf}
  System::Call 'kernel32::GetCurrentProcess() p .r4'
  System::Call 'advapi32::OpenProcessToken(p r4, i 8, *p .r5) i .r6'
  StrCpy $9 0
  ${If} $6 != 0
    System::Alloc 1024
    Pop $7
    System::Call 'advapi32::GetTokenInformation(p r5, i 1, p r7, i 1024, *i .r8) i .r6'
    ${If} $6 != 0
      System::Call '*$7(p .r8)'
      System::Call 'advapi32::EqualSid(p r1, p r8) i .r9'
    ${EndIf}
    System::Free $7
    System::Call 'kernel32::CloseHandle(p r5)'
  ${EndIf}
  System::Call 'kernel32::LocalFree(p r2)'
  ${If} $9 != 0
    Push 1
    Return
  ${EndIf}
  invalid_workspace:
  System::Call 'kernel32::CloseHandle(p "$WorkspaceHandle")'
  Push 0
FunctionEnd
