!macro NSIS_HOOK_POSTUNINSTALL
  ; Clear the location of an uninstalled app even when the user keeps their data.
  ; Tauri already clears it when deleting app data and switches shell context.
  ${If} $UpdateMode <> 1
  ${AndIf} $DeleteAppDataCheckboxState <> 1
    Push $0
    ReadRegStr $0 SHCTX "${MANUPRODUCTKEY}" ""
    ${If} $0 == $INSTDIR
    ${AndIfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ${AndIfNot} ${FileExists} "$INSTDIR\uninstall.exe"
      ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
      ${If} $0 == ""
        DeleteRegValue SHCTX "${MANUPRODUCTKEY}" ""
        ; NSIS saves the installer language in HKCU even with one language.
        !if "${INSTALLMODE}" == "currentUser"
          DeleteRegValue SHCTX "${MANUPRODUCTKEY}" "Installer Language"
        !else if "${INSTALLMODE}" == "both"
          ${If} $MultiUser.InstallMode == "CurrentUser"
            DeleteRegValue SHCTX "${MANUPRODUCTKEY}" "Installer Language"
          ${EndIf}
        !endif
        DeleteRegKey /ifempty SHCTX "${MANUPRODUCTKEY}"
      ${EndIf}
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend
