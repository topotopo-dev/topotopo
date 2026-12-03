!define TOPO_CLASSES "Software\Classes"
!define TOPO_DISCOVERY "Software\TopoTopo"
!define TOPO_PACKAGE "TopoTopo.Desktop.Package"
!define TOPO_WORKSPACE "TopoTopo.Desktop.Workspace"

!macro customHeader
  # One-click per-user builds otherwise use the package name as the folder name.
  !undef APP_FILENAME
  !define APP_FILENAME "${PRODUCT_FILENAME}"
!macroend

!macro requireClosedFile RELATIVE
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
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close TopoTopo and any cooks using $INSTDIR\${RELATIVE}, then choose Retry." /SD IDCANCEL IDRETRY +3
    SetErrorLevel 32
    Quit
  ${Loop}
!macroend

!macro customCheckAppRunning
  !insertmacro requireClosedFile "${APP_EXECUTABLE_FILENAME}"
  !insertmacro requireClosedFile "resources\engine\node.exe"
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
  !insertmacro registerTopoFile ".topo" "${TOPO_PACKAGE}" "TopoTopo.Package" "TopoTopo package" '"$appExe",0'
  !insertmacro registerTopoFile ".topows" "${TOPO_WORKSPACE}" "TopoTopo.Workspace" "TopoTopo workspace" '"$INSTDIR\resources\topotopo-workspace.ico",0'
  DeleteRegKey HKCU "${TOPO_CLASSES}\Directory\shell\TopoTopo"
  DeleteRegKey HKCU "${TOPO_CLASSES}\Directory\Background\shell\TopoTopo"
  DeleteRegKey HKCU "${TOPO_CLASSES}\Applications\topotopo-open.exe"
  !insertmacro notifyTopoAssociations
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    # The embedded installer stores a copy for differential updates.
    !ifdef APP_INSTALLER_STORE_FILE
      Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
      ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
      RMDir "$0"
    !endif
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
