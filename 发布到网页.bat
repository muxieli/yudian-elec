@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 发布到网页 —— 电气元件实物图教学系统

echo ============================================================
echo   发布到网页（https://yudian-elec.pages.dev）
echo.
echo   做的事：
echo     1. 把当前内容打包成静态站点（生成 release\static）
echo     2. 上传到 Cloudflare Pages
echo.
echo   前提：内容已经改好了（改数据/换图片，见「本地管理.bat」）
echo ============================================================
echo.

echo [1/2] 正在打包…
python tools\make_static.py --zip
if errorlevel 1 (
  echo.
  echo   [失败] 打包没通过，把上面的报错发我看看。
  pause
  exit /b 1
)

echo.
echo [2/2] 正在上传到 Cloudflare…
set CLOUDFLARE_ACCOUNT_ID=182579ad02daa64da496d181990498d9
call npx --yes wrangler pages deploy release\static --project-name=yudian-elec --branch=main
if errorlevel 1 (
  echo.
  echo   [失败] 上传没成功，把上面的报错发我看看。
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   发布完成
echo.
echo   线上地址： https://yudian-elec.pages.dev
echo.
echo   页面会立刻更新；如果你换了图片，缓存最长 1 小时，
echo   想马上看到就按 Ctrl+F5 强制刷新一下。
echo ============================================================
pause
