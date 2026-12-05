@echo off
REM OPTIONAL one-time step (needs Node.js + internet). See fetch-libs.sh for details.
cd /d "%~dp0\.."
set L=app\src\main\assets\libs
if not exist "%L%" mkdir "%L%"
call npm install --no-save --no-audit --no-fund html2canvas@1.4.1 mammoth@1.6.0 xlsx@0.18.5 pdf-lib-plus-encrypt@1.1.0 tesseract.js@5.1.1 tesseract.js-core@5.1.1 @tesseract.js-data/eng@1.0.0 esbuild || exit /b 1
copy /y node_modules\html2canvas\dist\html2canvas.min.js "%L%\" >nul
copy /y node_modules\mammoth\mammoth.browser.min.js "%L%\" >nul
copy /y node_modules\xlsx\dist\xlsx.full.min.js "%L%\" >nul
call npx esbuild scripts\enc-entry.js --bundle --format=esm --platform=browser --outfile="%L%\pdf-lib-plus-encrypt.mjs" || exit /b 1
if not exist "%L%\tesseract\lang" mkdir "%L%\tesseract\lang"
copy /y node_modules\tesseract.js\dist\tesseract.min.js "%L%\tesseract\" >nul
copy /y node_modules\tesseract.js\dist\worker.min.js "%L%\tesseract\" >nul
copy /y node_modules\tesseract.js-core\tesseract-core* "%L%\tesseract\" >nul
for /r node_modules\@tesseract.js-data\eng %%f in (eng.traineddata.gz) do copy /y "%%f" "%L%\tesseract\lang\" >nul
echo Done. Rebuild the app in Android Studio.
