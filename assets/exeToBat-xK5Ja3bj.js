import{n as e}from"./Formats-BvgpdCvX.js";import{t}from"./buffer-C2ROX3mf.js";import{r as n,s as r}from"./common-cljPXqia.js";var i=t(),a=`application/vnd.microsoft.portable-executable`,o=class{name=`exeToBat`;supportedFormats=[e.EXE.builder(`exe`).from(),e.BATCH.builder(`bat`).lossless().to()];ready=!1;async init(){this.ready=!0}async doConvert(t,n,r,i){if(i?.log(`Converting ${t.length} file(s): ${n.mime} → ${r.mime}`,`debug`),n.mime!==a||r.mime!==e.BATCH.mime)throw TypeError(`This handler only supports EXE to BAT conversion`);let o=[];for(let e of t){let t=await this.convertExeToBat(e,i);o.push(t)}return o}async convertExeToBat(e,t){let a=r(e.name),o=`${a}.bat`;t?.log(`Converting ${e.name} (${e.bytes.length} bytes)`,`debug`);let s=i.Buffer.from(e.bytes).toString(`base64`);t?.log(`Base64 length: ${s.length}`,`debug`);let c=this.generateBatchWrapper(a,s);t?.log(`Batch content length: ${c.length}`,`debug`);let l;try{l=n(c),t?.log(`Successfully encoded batch content`,`debug`)}catch(e){throw Error(`Failed to encode batch content`,{cause:e})}return{name:o,bytes:l}}generateBatchWrapper(e,t){return`@echo off
setlocal

:: Auto-generated EXE-embedded batch
:: Reconstructs and runs ${e}

set "outExe=%TEMP%\\${e.replaceAll(`%`,`%%`)}.exe"
set "b64file=%TEMP%\\payload.b64"
set "selfBat=%~f0"

echo Extracting payload to %b64file%...

:: Clean up existing files
if exist "%b64file%" del "%b64file%"
if exist "%outExe%" del "%outExe%"

:: Fast extraction using PowerShell
:: Paths go through the environment, so quotes in them cannot break the PowerShell command
powershell -NoProfile -Command "$lines = Get-Content -LiteralPath $env:selfBat; $start = $lines.IndexOf('-----BEGIN PAYLOAD-----') + 1; $end = $lines.IndexOf('-----END PAYLOAD-----'); $payload = $lines[$start..($end-1)]; Set-Content -LiteralPath $env:b64file -Value $payload -Encoding ASCII"

:: Debug: Check if payload was extracted
if exist "%b64file%" (
  echo Payload extracted successfully
  for %%i in ("%b64file%") do echo Payload size: %%~zi bytes
) else (
  echo ERROR: Payload extraction failed
  exit /b 1
)

echo Decoding using certutil...
certutil -decode "%b64file%" "%outExe%"

:: Debug: Check certutil result
if %errorlevel% equ 0 (
  echo Certutil decoding successful
) else (
  echo ERROR: Certutil failed with error code %errorlevel%
  echo Checking payload content...
  type "%b64file%" | find /C "TV" >nul
  if errorlevel 1 (
    echo ERROR: Payload does not appear to be valid base64
  ) else (
    echo Payload appears to be base64 but certutil failed
  )
)

if exist "%outExe%" (
  echo Running %outExe%...
  start "" "%outExe%"
) else (
  echo ERROR: reconstruction failed.
)

exit /b 0

-----BEGIN PAYLOAD-----
${t}
-----END PAYLOAD-----`}};export{o as default};