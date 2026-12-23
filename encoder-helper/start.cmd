@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo Не найден Node.js 20+. Установите Node.js с https://nodejs.org/ и запустите снова.
    pause
    exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
    echo Не найден ffmpeg в PATH. Установите ffmpeg и добавьте папку bin в PATH.
    pause
    exit /b 1
)

where ffprobe >nul 2>nul
if errorlevel 1 (
    echo Не найден ffprobe в PATH. Он обычно устанавливается вместе с ffmpeg.
    pause
    exit /b 1
)

node "%~dp0helper.js"
pause
