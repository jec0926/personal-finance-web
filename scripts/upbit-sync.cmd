@echo off
rem Upbit holdings collector for Windows Task Scheduler (runs from this repo)
cd /d "%~dp0.."
node scripts\upbit-sync.mjs >> "%~dp0upbit-sync.log" 2>&1
