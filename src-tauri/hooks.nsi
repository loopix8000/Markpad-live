; NSIS installer hooks, included by the bundler template
; (crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi) and inserted from
; `!ifmacrodef NSIS_HOOK_POSTINSTALL` / `!ifmacrodef NSIS_HOOK_POSTUNINSTALL`.
; There is no underscore between POST and INSTALL, and `!ifmacrodef` is a
; compile-time conditional, so any other spelling is skipped in silence.
;
; Everything a hook does here has to be something the template does not already
; do. The template creates the desktop shortcut from the finish-page checkbox
; (and automatically for silent and passive installs), registers every extension
; in `bundle.fileAssociations` via APP_ASSOCIATE, and writes every
; key through SHCTX so it follows `installMode`. Duplicating any of that from
; here overrides a choice the user was already given.

; Drop the uninstall entry a pre-2.7 custom install left in one hive.
;
; Those installs wrote `UninstallString = "…\Markpad.exe" --uninstall` under the
; same key this installer uses. Section Install overwrites that value, but only
; in SHCTX -- so when the old install chose the other hive, its entry survives as
; a second Add/Remove Programs row pointing at a command the binary no longer
; answers. Only the custom installer ever wrote `--uninstall`, so matching on the
; tail of the value cannot hit an entry this installer owns.
;
; DeleteRegKey under HKLM fails without elevation. That is left as a silent
; no-op: the binary forwards a stray `--uninstall` to uninstall.exe on its own,
; which is the same outcome by a slower road.
!macro MARKPAD_DROP_LEGACY_UNINSTALL_ENTRY HIVE
  Push $0
  Push $1
  ClearErrors
  ReadRegStr $0 ${HIVE} "${UNINSTKEY}" "UninstallString"
  ${IfNot} ${Errors}
    StrCpy $1 $0 "" -11
    ${If} $1 == "--uninstall"
      DeleteRegKey ${HIVE} "${UNINSTKEY}"
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
!macroend

; The ProgID the bundler template registers the Markdown extensions under. It is
; `bundle.fileAssociations[].name` from tauri.conf.json verbatim -- the template
; expands `{{or association.name ext}}` into the APP_ASSOCIATE FILECLASS
; argument -- and nothing in the build exports it as a define, so it is repeated
; here. scripts/release.workflows.test.ts fails if the two ever disagree.
!define MARKPAD_PROGID "MarkpadLive.Markdown"

; Make Markpad selectable from Explorer's "Open with" list (#756).
;
; APP_ASSOCIATE writes one thing: `.md`'s default value, meaning "Markpad is the
; handler for .md". Since Windows 8 that value is not the handler -- an existing
; `.md\UserChoice`, written by the shell when the user or another installer last
; picked something, wins over it, and no installer may write UserChoice itself.
; So on a machine that already had a Markdown handler the association silently
; loses, which is the whole of what the reporter sees.
;
; The way back is the Open With dialog, and that dialog does not enumerate
; default-value handlers. It reads `OpenWithProgids` on the extension and
; `Software\Classes\Applications\<exe>` entries carrying a matching
; SupportedTypes. The template writes neither, so Markpad appears in that list
; only while it already is the default -- exactly when it is not needed. These
; four keys are what put it there in the case that matters.
;
; SupportedTypes is what filters the Applications entry into the list for a
; given extension; FriendlyAppName is the label, without which the row reads
; "Markpad.exe".
!macro MARKPAD_REGISTER_OPEN_WITH
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".md" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".markdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".mdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".mkd" ""
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "${MARKPAD_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "${MARKPAD_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.mdown\OpenWithProgids" "${MARKPAD_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.mkd\OpenWithProgids" "${MARKPAD_PROGID}" ""
!macroend

; And hand them back. The Applications key is addressed by executable *name*,
; not path, so a portable copy the user pointed Explorer at by hand owns the
; same key -- deleting it outright would take that association down with this
; install. Matching the command against $INSTDIR first is what the template
; already does for deep links, and it is the same rule #255 asked for.
;
; The OpenWithProgids values name ${MARKPAD_PROGID}, a ProgID APP_UNASSOCIATE
; has just deleted, so they point at nothing by the time this runs either way.
!macro MARKPAD_UNREGISTER_OPEN_WITH
  Push $0
  ReadRegStr $0 SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" ""
  ${If} $0 == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
    DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe"
  ${EndIf}
  Pop $0
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "${MARKPAD_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "${MARKPAD_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.mdown\OpenWithProgids" "${MARKPAD_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.mkd\OpenWithProgids" "${MARKPAD_PROGID}"
!macroend

; Give the Markdown extensions a document icon of their own (#975).
;
; APP_ASSOCIATE points the ProgID's DefaultIcon at `Markpad.exe,0`, so Explorer
; draws every Markdown file with the app icon. The bundler embeds one icon in
; the executable and has no per-association icon option, so the file icon is
; shipped next to the executable and DefaultIcon is pointed at it.
;
; `${__FILEDIR__}` has to be read here, at the top level: inside a macro body it
; would expand where the macro is inserted, which is the bundler's script.
!define MARKPAD_FILE_ICON_SOURCE "${__FILEDIR__}\icons\markdown-file.ico"
!define MARKPAD_FILE_ICON "$INSTDIR\markdown-file.ico"

!macro MARKPAD_REGISTER_FILE_ICON
  File "/oname=${MARKPAD_FILE_ICON}" "${MARKPAD_FILE_ICON_SOURCE}"
  WriteRegStr SHCTX "Software\Classes\${MARKPAD_PROGID}\DefaultIcon" "" "${MARKPAD_FILE_ICON}"
!macroend

; 업데이트로 앱 아이콘이 바뀌었을 때 Explorer가 새 아이콘을 다시 그리게 한다.
;
; Explorer는 꺼낸 아이콘을 자체 캐시(iconcache_*.db)에 파일과 아이콘 번호로 저장한다. 업데이트는 같은
; 경로에 새 Markpad.exe를, 같은 번호에 새 아이콘을 넣으므로 캐시가 바뀐 걸 모르고, 바로 가기(특히
; 작업 표시줄 고정)는 캐시를 다시 만들 때까지 옛 그림을 보여준다. 게다가 업데이트 모드(업데이터가 넘기는
; `/UPDATE`)에서 템플릿은 CreateOrUpdateStartMenuShortcut / ...DesktopShortcut을 건너뛰므로, 다시
; 읽게 만들 바로 가기 쓰기도 일어나지 않는다.
;
; 아래 SHCNE_ASSOCCHANGED는 파일 연결에 관한 알림이라 이것만으로는 부족하다. 그래서 이 설치를 가리키는
; 바로 가기마다, 그리고 실행 파일 자체에 SHCNE_UPDATEITEM(0x2000) / SHCNF_PATHW(0x5)를 보내 셸이 그
; 항목의 아이콘을 버리고 다시 꺼내게 한다. 바로 가기는 알리기만 하고 만들지 않는다. 사용자가 지운 바로
; 가기는 지운 채로 남는다.
;
; 작업 표시줄 고정은 설치 방식과 상관없이 사용자의 로밍 AppData 아래에 있다. SetShellVarContext all이면
; $APPDATA가 ProgramData를 가리키므로 폴더는 환경 변수에서 읽는다. 고정 항목은 이름이 바뀔 수 있어서
; 폴더의 .lnk를 이름이 아니라 대상으로 확인한다.
;
; IsShortcutTarget(템플릿의 utils.nsh)은 $0-$3을 쓰고, $4-$6은 반복문이 쓴다.
!define MARKPAD_TASKBAR_PINS "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"

!macro MARKPAD_REPORT_SHORTCUT_ICON SHORTCUT
  ${If} ${FileExists} "${SHORTCUT}"
    !insertmacro IsShortcutTarget "${SHORTCUT}" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 = 1
      System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x5, w "${SHORTCUT}", p 0)'
    ${EndIf}
  ${EndIf}
!macroend

!macro MARKPAD_REFRESH_APP_ICON
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6

  System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x5, w "$INSTDIR\${MAINBINARYNAME}.exe", p 0)'

  !if "${STARTMENUFOLDER}" != ""
    !insertmacro MARKPAD_REPORT_SHORTCUT_ICON "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  !endif
  !insertmacro MARKPAD_REPORT_SHORTCUT_ICON "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro MARKPAD_REPORT_SHORTCUT_ICON "$DESKTOP\${PRODUCTNAME}.lnk"

  ReadEnvStr $4 APPDATA
  ${If} $4 != ""
    FindFirst $5 $6 "$4\${MARKPAD_TASKBAR_PINS}\*.lnk"
    ${DoWhile} $6 != ""
      !insertmacro MARKPAD_REPORT_SHORTCUT_ICON "$4\${MARKPAD_TASKBAR_PINS}\$6"
      FindNext $5 $6
    ${Loop}
    FindClose $5
  ${EndIf}

  ; 위 알림은 셸이 문서로 정한 방법이지만 Windows 10·11에서는 작업 표시줄 고정 단추까지 닿지 않을 때가
  ; 있다. `ie4uinit.exe -show`는 Explorer를 다시 시작하지 않고 사용자의 아이콘 캐시를 새로 고치는 기본
  ; 도구다. System32에 64비트 파일로만 있고 32비트 설치 프로그램에는 System32가 SysWOW64로 보이므로
  ; Sysnative를 먼저 본다. 없으면(옛 Windows) 아무것도 하지 않고, 종료 코드도 따지지 않는다.
  ${If} ${FileExists} "$WINDIR\Sysnative\ie4uinit.exe"
    nsExec::Exec '"$WINDIR\Sysnative\ie4uinit.exe" -show'
    Pop $0
  ${ElseIf} ${FileExists} "$SYSDIR\ie4uinit.exe"
    nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
    Pop $0
  ${EndIf}

  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; 업데이트 뒤에는 명령줄 인자 없이 앱을 다시 띄운다.
;
; 업데이터는 실행 중이던 앱의 인자를 `/ARGS` 뒤에 붙여 넘기고, 템플릿의 .onInstSuccess가
; `${GetOptions} $CMDLINE "/ARGS"`로 읽어 새 앱에 그대로 넘긴다. 그런데 GetOptions는 값의 첫 글자와 끝
; 글자가 같은 따옴표면 둘을 벗긴다. 탐색기에서 `C:\My Docs\a.md`를 열어 시작한 앱은 인자가 그것 하나라
; 업데이터가 넘긴 `"C:\My Docs\a.md"`가 `C:\My Docs\a.md`가 되고, 새 앱은 `C:\My`와 `Docs\a.md`
; 두 인자를 받는다. 둘 다 없는 파일이라 앱은 새로 만들 문서로 보고 빈 탭을 열고, 그 탭이 복원된 문서
; 앞에 문서와 같은 이름으로 뜬다.
;
; 따옴표를 고쳐 넘겨도 옳지 않다. 인자는 그 실행에서 열 파일이지 세션이 아니다. 열려 있던 문서는 창
; 복원이 되돌리고, 사용자가 그 사이 닫은 파일을 인자가 다시 열면 안 된다. 그래서 고치지 않고 뗀다.
;
; $CMDLINE은 쓸 수 있는 변수고, 이 훅은 .onInstSuccess보다 먼저 돈다. ` /ARGS`부터 끝까지 잘라내면
; 그 앞의 `/R`은 남아 앱은 다시 뜨고, GetOptions는 `/ARGS`를 찾지 못해 빈 문자열을 넘긴다. 설치
; 프로그램 경로에는 `/`가 올 수 없고 업데이터는 `/ARGS`를 자기 옵션 뒤에 붙이므로, 처음 나오는
; ` /ARGS`가 그 옵션이다.
!macro MARKPAD_DROP_RELAUNCH_ARGS
  ${If} $UpdateMode = 1
    Push $0
    Push $1
    StrCpy $0 0
    ${Do}
      StrCpy $1 $CMDLINE 6 $0
      ${If} $1 == " /ARGS"
        StrCpy $CMDLINE $CMDLINE $0
        ${ExitDo}
      ${EndIf}
      IntOp $0 $0 + 1
    ${LoopUntil} $1 == ""
    Pop $1
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro MARKPAD_DROP_RELAUNCH_ARGS
  !insertmacro MARKPAD_REGISTER_OPEN_WITH
  !insertmacro MARKPAD_REGISTER_FILE_ICON

  ; The template registers the file associations through FileAssociation.nsh but
  ; never inserts that header's own UPDATEFILEASSOC, so Explorer can go on
  ; serving the previous handler and icon for `.md` until the next logon.
  ; Broadcasting SHCNE_ASSOCCHANGED (0x08000000) with SHCNF_IDLIST (0) and two
  ; null items is the documented way to tell it to re-read them. It covers the
  ; keys above too.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; 템플릿이 바로 가기를 만들거나 옮긴 뒤에 실행되므로 그 바로 가기도 함께 알린다.
  !insertmacro MARKPAD_REFRESH_APP_ICON

  ; Section Install has already written the good value into SHCTX by the time
  ; this hook runs, so neither pass can match the entry that was just written.
  !insertmacro MARKPAD_DROP_LEGACY_UNINSTALL_ENTRY HKCU
  !insertmacro MARKPAD_DROP_LEGACY_UNINSTALL_ENTRY HKLM
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro MARKPAD_UNREGISTER_OPEN_WITH

  ; APP_UNASSOCIATE already removed the ProgID with its DefaultIcon. The template
  ; tried to remove $INSTDIR before this hook ran, which fails while the icon is
  ; still in it, so retry once the icon is gone.
  Delete "${MARKPAD_FILE_ICON}"
  RMDir "$INSTDIR"

  ; And again once APP_UNASSOCIATE has handed `.md` back.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
