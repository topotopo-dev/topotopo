!define TOPO_CLASSES "Software\Classes"
!define TOPO_DISCOVERY "Software\TopoTopo"
!define TOPO_PACKAGE "TopoTopo.Desktop.Package"
!define TOPO_WORKSPACE "TopoTopo.Desktop.Workspace"
!define TOPO_UPDATER "$LOCALAPPDATA\topotopo-desktop-updater"
!define TOPO_BLOCKED_VERSION "${TOPO_UPDATER}\blocked-version"

!macro customHeader
  # One-click per-user builds otherwise use the package name as the folder name.
  !undef APP_FILENAME
  !define APP_FILENAME "${PRODUCT_FILENAME}"
!macroend

!macro requireClosedFile RELATIVE REPORT_BUSY
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\${RELATIVE}"
      ${ExitDo}
    ${EndIf}
    # OPEN_EXISTING with write access checks whether Windows can replace this file.
    # The probe shares all access and never writes to the file.
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${RELATIVE}", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r0'
    ${If} $0 != -1
      System::Call 'kernel32::CloseHandle(p r0)'
      ${ExitDo}
    ${EndIf}
    !ifndef BUILD_UNINSTALLER
      ${If} ${Silent}
      ${AndIf} ${isUpdated}
        ${If} $R8 > 0
          IntOp $R8 $R8 - 1
          Sleep 1000
          ${Continue}
        ${EndIf}
        !if "${REPORT_BUSY}" == "yes"
          CreateDirectory "${TOPO_UPDATER}"
          ClearErrors
          FileOpen $0 "${TOPO_BLOCKED_VERSION}" w
          ${IfNot} ${Errors}
            FileWrite $0 "${VERSION}"
            FileClose $0
          ${EndIf}
        !endif
        SetErrorLevel 32
        Quit
      ${EndIf}
    !endif
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close TopoTopo and any cooks using $INSTDIR\${RELATIVE}, then choose Retry." /SD IDCANCEL IDRETRY +3
    SetErrorLevel 32
    Quit
  ${Loop}
!macroend

!macro customCheckAppRunning
  # Only the incoming installer waits. The old uninstaller is already retried by NSIS.
  !ifndef BUILD_UNINSTALLER
    StrCpy $R8 120
  !endif
  !insertmacro requireClosedFile "${APP_EXECUTABLE_FILENAME}" no
  !insertmacro requireClosedFile "resources\engine\node.exe" yes
!macroend

!macro registerTopoFile EXT PROGID LEGACY DESCRIPTION ICON
  WriteRegStr HKCU "${TOPO_CLASSES}\${PROGID}" "" "${DESCRIPTION}"
  WriteRegStr HKCU "${TOPO_CLASSES}\${PROGID}" "AppUserModelID" "${APP_ID}"
  WriteRegStr HKCU "${TOPO_CLASSES}\${PROGID}\DefaultIcon" "" '${ICON}'
  WriteRegStr HKCU "${TOPO_CLASSES}\${PROGID}\shell\open\command" "" '"$appExe" "%1"'
  WriteRegNone HKCU "${TOPO_CLASSES}\${EXT}\OpenWithProgids" "${PROGID}"

  # Replace the retired command-line handler and preserve other defaults.
  ReadRegStr $0 HKCU "${TOPO_CLASSES}\${EXT}" ""
  ReadRegStr $1 HKLM "${TOPO_CLASSES}\${EXT}" ""
  ${If} $0 == "${LEGACY}"
    WriteRegStr HKCU "${TOPO_CLASSES}\${EXT}" "" "${PROGID}"
  ${ElseIf} $0 == ""
  ${AndIf} $1 == ""
    WriteRegStr HKCU "${TOPO_CLASSES}\${EXT}" "" "${PROGID}"
  ${EndIf}
  DeleteRegValue HKCU "${TOPO_CLASSES}\${EXT}\OpenWithProgids" "${LEGACY}"
  DeleteRegKey HKCU "${TOPO_CLASSES}\${LEGACY}"
!macroend

!macro notifyTopoAssociations
  # SHCNE_ASSOCCHANGED, SHCNF_IDLIST
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0) v'
!macroend

!macro unregisterTopoFile EXT PROGID
  ReadRegStr $0 HKCU "${TOPO_CLASSES}\${EXT}" ""
  ${If} $0 == "${PROGID}"
    DeleteRegValue HKCU "${TOPO_CLASSES}\${EXT}" ""
  ${EndIf}
  DeleteRegValue HKCU "${TOPO_CLASSES}\${EXT}\OpenWithProgids" "${PROGID}"
  # The shell retains keys containing any values, including another app's unnamed default.
  System::Call 'shlwapi::SHDeleteEmptyKeyW(p 0x80000001, w "${TOPO_CLASSES}\${EXT}\OpenWithProgids")'
  System::Call 'shlwapi::SHDeleteEmptyKeyW(p 0x80000001, w "${TOPO_CLASSES}\${EXT}")'
  DeleteRegKey HKCU "${TOPO_CLASSES}\${PROGID}"
!macroend

!macro customInstall
  WriteRegStr HKCU "${TOPO_DISCOVERY}" "App" "$appExe"
  WriteRegStr HKCU "${TOPO_DISCOVERY}" "Node" "$INSTDIR\resources\engine\node.exe"
  WriteRegStr HKCU "${TOPO_DISCOVERY}" "Cli" "$INSTDIR\resources\engine\dist\cli.js"
  WriteRegStr HKCU "${TOPO_DISCOVERY}" "Version" "${VERSION}"
  # Protocol activation accepts a single run ID. Keep other applications' registrations.
  ReadRegStr $0 HKCR "topotopo\shell\open\command" ""
  ${If} $0 == ""
  ${OrIf} $0 == '"$appExe" -- "%1"'
    WriteRegStr HKCU "${TOPO_CLASSES}\topotopo" "" "URL:TopoTopo Bench"
    WriteRegStr HKCU "${TOPO_CLASSES}\topotopo" "URL Protocol" ""
    WriteRegStr HKCU "${TOPO_CLASSES}\topotopo\DefaultIcon" "" '"$appExe",0'
    WriteRegStr HKCU "${TOPO_CLASSES}\topotopo\shell\open\command" "" '"$appExe" -- "%1"'
  ${EndIf}
  !insertmacro registerTopoFile ".topo" "${TOPO_PACKAGE}" "TopoTopo.Package" "TopoTopo package" '"$appExe",0'
  !insertmacro registerTopoFile ".topows" "${TOPO_WORKSPACE}" "TopoTopo.Workspace" "TopoTopo workspace" '"$INSTDIR\resources\topotopo-workspace.ico",0'
  DeleteRegKey HKCU "${TOPO_CLASSES}\Directory\shell\TopoTopo"
  DeleteRegKey HKCU "${TOPO_CLASSES}\Directory\Background\shell\TopoTopo"
  DeleteRegKey HKCU "${TOPO_CLASSES}\Applications\topotopo-open.exe"
  !insertmacro notifyTopoAssociations
  Delete "${TOPO_BLOCKED_VERSION}"
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    # This cache includes pending installers and blockmaps as well as the current installer.
    RMDir /r "${TOPO_UPDATER}"
    ReadRegStr $0 HKCU "${TOPO_CLASSES}\topotopo\shell\open\command" ""
    ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
      DeleteRegKey HKCU "${TOPO_CLASSES}\topotopo"
    ${EndIf}
    !insertmacro unregisterTopoFile ".topo" "${TOPO_PACKAGE}"
    !insertmacro unregisterTopoFile ".topows" "${TOPO_WORKSPACE}"
    ReadRegStr $0 HKCU "${TOPO_DISCOVERY}" "App"
    ${If} $0 == "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      DeleteRegValue HKCU "${TOPO_DISCOVERY}" "App"
      DeleteRegValue HKCU "${TOPO_DISCOVERY}" "Node"
      DeleteRegValue HKCU "${TOPO_DISCOVERY}" "Cli"
      DeleteRegValue HKCU "${TOPO_DISCOVERY}" "Version"
      System::Call 'shlwapi::SHDeleteEmptyKeyW(p 0x80000001, w "${TOPO_DISCOVERY}")'
    ${EndIf}
    !insertmacro notifyTopoAssociations
  ${EndIf}
!macroend
