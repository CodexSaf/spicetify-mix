@echo off
cd /d "%~dp0"
python Tolik.py
if errorlevel 1 pause
