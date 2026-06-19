@echo off
REM ───────────────────────────────────────────────
REM  변경사항 자동 커밋 + GitHub 푸시
REM  - 변경 없으면 아무것도 안 함
REM  - 원격이 앞서있으면 중단 (덮어쓰기 방지)
REM  - 수동 실행도 가능 ("나 다 했어" 버튼처럼)
REM ───────────────────────────────────────────────

cd /d "%~dp0"

for /f "tokens=2 delims==" %%I in ('wmic os get localdatetime /value') do set DT=%%I
set TS=%DT:~0,4%-%DT:~4,2%-%DT:~6,2% %DT:~8,2%:%DT:~10,2%

REM 변경사항 있는지 체크
set HAS_CHANGES=0
git status --porcelain | findstr . >nul && set HAS_CHANGES=1

REM 푸시 대기 커밋 있는지 체크
set AHEAD=0
for /f %%a in ('git rev-list --count "@{u}..HEAD" 2^>nul') do set AHEAD=%%a

if "%HAS_CHANGES%"=="0" if "%AHEAD%"=="0" (
    exit /b 0
)

echo. >> auto-sync.log
echo [%TS%] === auto-push === >> auto-sync.log

REM 원격에 새 커밋이 있는지 확인
git fetch origin >nul 2>&1
set BEHIND=0
for /f %%a in ('git rev-list --count "HEAD..@{u}" 2^>nul') do set BEHIND=%%a

if not "%BEHIND%"=="0" (
    echo [%TS%] !! 원격에 새 커밋 %BEHIND%개 있음 - 중단. 먼저 pull 필요 !! >> auto-sync.log
    exit /b 1
)

REM 변경사항 있으면 커밋
if "%HAS_CHANGES%"=="1" (
    git add -A >> auto-sync.log 2>&1
    git commit -m "자동 동기화 %TS%" >> auto-sync.log 2>&1
    echo [%TS%] 커밋 완료 >> auto-sync.log
)

REM 푸시
git push >> auto-sync.log 2>&1
if %errorlevel%==0 (
    echo [%TS%] 푸시 OK >> auto-sync.log
) else (
    echo [%TS%] !! 푸시 실패 !! >> auto-sync.log
)
