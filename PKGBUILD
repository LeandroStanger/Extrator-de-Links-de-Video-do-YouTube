pkgname=extrator-de-videos
pkgver=1.0.0
pkgrel=19
pkgdesc='Extrator de Links de Vídeo do YouTube'
arch=('any')
license=('GPL-3.0-only')
depends=('electron' 'php' 'yt-dlp')

package() {
  install -Dm644 "$startdir/desktop/main.cjs" "$pkgdir/usr/lib/$pkgname/desktop/main.cjs"
  install -Dm644 "$startdir/desktop/preload.cjs" "$pkgdir/usr/lib/$pkgname/desktop/preload.cjs"
  install -Dm644 "$startdir/package.json" "$pkgdir/usr/lib/$pkgname/package.json"
  install -Dm644 "$startdir/extrator-de-videos.png" \
    "$pkgdir/usr/lib/$pkgname/extrator-de-videos.png"
  install -Dm644 "$startdir/server.php" "$pkgdir/usr/lib/$pkgname/server.php"
  install -Dm644 "$startdir/public/index.html" "$pkgdir/usr/lib/$pkgname/public/index.html"
  install -Dm644 "$startdir/public/script.js" "$pkgdir/usr/lib/$pkgname/public/script.js"
  install -Dm644 "$startdir/public/locales/pt.json" \
    "$pkgdir/usr/lib/$pkgname/public/locales/pt.json"
  install -Dm644 "$startdir/public/locales/en.json" \
    "$pkgdir/usr/lib/$pkgname/public/locales/en.json"
  install -Dm644 "$startdir/public/locales/es.json" \
    "$pkgdir/usr/lib/$pkgname/public/locales/es.json"
  install -Dm644 "$startdir/public/style.css" "$pkgdir/usr/lib/$pkgname/public/style.css"
  install -Dm644 "$startdir/LICENSE.en.txt" \
    "$pkgdir/usr/lib/$pkgname/LICENSE.en.txt"
  install -Dm644 "$startdir/LICENSE.pt-br.txt" \
    "$pkgdir/usr/lib/$pkgname/LICENSE.pt-br.txt"
  install -Dm644 "$startdir/LICENSE.es.txt" \
    "$pkgdir/usr/lib/$pkgname/LICENSE.es.txt"
  install -Dm644 "$startdir/public/extrator-de-videos.png" \
    "$pkgdir/usr/lib/$pkgname/public/extrator-de-videos.png"
  install -Dm755 "$startdir/extrator-de-videos" "$pkgdir/usr/bin/extrator-de-videos"
  install -Dm644 "$startdir/extrator-de-videos.png" \
    "$pkgdir/usr/share/icons/hicolor/512x512/apps/extrator-de-videos.png"
  install -Dm644 "$startdir/LICENSE" "$pkgdir/usr/share/licenses/$pkgname/LICENSE"
  install -Dm644 "$startdir/extrator-de-videos.desktop" \
    "$pkgdir/usr/share/applications/extrator-de-videos.desktop"
}
