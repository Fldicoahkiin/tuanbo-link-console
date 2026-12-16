; A visible starting point for manual downloads. Updates and /S do not need a welcome page.
!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TEXT "请先保存工程并退出团播联动台。$\r$\n$\r$\n安装程序会为当前用户安装软件。解压音频分析组件可能需要几分钟，请等待安装完成，不要重复打开安装包。"
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Keep the same per-user scope as earlier one-click installations.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
