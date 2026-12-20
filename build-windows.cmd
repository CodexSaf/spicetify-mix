@echo off
cd /d "%~dp0"
node build.cjs || exit /b 1
"%windir%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /out:Mix-Windows.exe /resource:Mix.html,Mix.html MixWindows.cs
