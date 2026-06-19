@echo off
REM ───────────────────────────────────────────────
REM  로그온 시 GitHub 최신 변경사항 받아오기
REM  fast-forward만 허용 (충돌 시 자동 병합 안 함)
REM ───────────────────────────────────────────────

cd /d "%~dp0"

for /f "tokens=2 delims==" %%I in ('wmic os get localdatetime /value') do set DT=%%I
set TS=%DT:~0,4%-%DT:~4,2%-%DT:~6,2% %DT:~8,2%:%DT:~10,2%

echo. >> auto-sync.log
echo [%TS%] === auto-pull === >> auto-sync.log

git fetch origin >> auto-sync.log 2>&1
git merge --ff-only origin/main >> auto-sync.log 2>&1

if %errorlevel%==0 (
    echo [%TS%] pull OK >> auto-sync.log
) else (
    echo [%TS%] !! 자동 병합 불가 - 수동 처리 필요 !! >> auto-sync.log
)
