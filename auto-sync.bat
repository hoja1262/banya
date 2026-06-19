@echo off
REM ───────────────────────────────────────────────
REM  수동 동기화 (Pull + Push 한 번에)
REM  더블클릭하면 최신 받고 변경사항 올림
REM ───────────────────────────────────────────────

cd /d "%~dp0"
call auto-pull.bat
call auto-push.bat
