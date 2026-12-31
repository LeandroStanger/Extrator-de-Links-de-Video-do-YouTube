# Extrator de Links de Vídeo do YouTube

Aplicativo em PHP sem dependências de framework. O servidor usa `yt-dlp` para
buscar vídeos de canais e playlists; a interface continua sendo HTML, CSS e
JavaScript. Vídeos privados não são incluídos nos resultados.

## Requisitos

- PHP 8.1 ou superior, com `proc_open` habilitado.
- `yt-dlp` instalado e disponível no `PATH`.
- Navegador moderno com suporte a `fetch` e leitura de streams.

No Arch Linux, instale os requisitos com:

```sh
sudo pacman -S php yt-dlp
```

## Executar localmente

Na pasta do aplicativo:

```sh
php -S 127.0.0.1:3000 -t public server.php
```

Abra <http://localhost:3000>. O servidor embutido do PHP é para desenvolvimento;
use um servidor web configurado para PHP-FPM em produção.

## Aplicativo desktop (Arch Linux)

O aplicativo também pode ser aberto em uma janela desktop com Electron. O
servidor PHP é iniciado e encerrado junto com o aplicativo, e fica acessível
somente pelo próprio computador. PHP, Electron e `yt-dlp` são dependências do
sistema. A interface e os menus do Electron podem ser usados em português,
inglês e espanhol; a preferência de idioma fica salva no aplicativo.
As traduções da interface e dos menus ficam em arquivos separados por idioma
em `public/locales/` (`pt.json`, `en.json` e `es.json`).
O logo e as capturas de tela são mantidos em WebP; os builds geram um ícone PNG
de 512 × 512 para os instaladores e o menu do sistema.
O menu Ferramentas permite apagar cookies e cache manualmente, com confirmação;
idioma, canais salvos e demais configurações são preservados.
Na janela Sobre, inicialmente aparece somente o botão para verificar
atualizações; nenhuma consulta é iniciada até o usuário clicar. Durante a
verificação, o botão permite cancelar. Se houver uma atualização compatível,
o aplicativo inicia o download automaticamente; ao concluir, oferece
“Instalar atualização”. A interface não exibe barra de progresso. Só após a
instalação bem-sucedida, aparece “Reiniciar aplicativo”; clicar nele reinicia o
app para aplicar a atualização. No Windows, o instalador é seguido pela janela
Sobre com esse botão, sem iniciar a versão final diretamente.
No Linux, instalações AppImage, Pacman,
DEB, RPM e Flatpak baixam o pacote compatível e instalam pelo próprio aplicativo;
o gerenciador do sistema pode solicitar autorização. O Flatpak usa
`flatpak-spawn` para executar o instalador do host e precisa acessar `/tmp` e o
serviço Flatpak do usuário. No Windows, o aplicativo baixa o instalador NSIS e
fecha o app para instalar; após a instalação, abre Sobre para oferecer o reinício.
No macOS, o DMG continua sendo aberto pelo instalador nativo para instalação
manual.
Os arquivos de licença por idioma ficam na raiz: `LICENSE.en.txt`,
`LICENSE.pt-br.txt` e `LICENSE.es.txt`. As versões em português e espanhol
são traduções não oficiais; o texto inglês é o texto legal aplicável.
O projeto está licenciado sob GPL-3.0-only; o texto completo está disponível
em <https://www.gnu.org/licenses/gpl-3.0.html>.

Para executar a partir do código-fonte, instale as dependências e inicie o
Electron na pasta do aplicativo:

```sh
sudo pacman -S electron php yt-dlp
electron .
```

Para construir o pacote nativo, compatível com distribuições Arch Linux:

```sh
sudo pacman -S nodejs npm
npm ci
makepkg -f
architecture=$(uname -m)
mv extrator-de-videos-1.5.0-1-any.pkg.tar.zst "extrator-de-links-de-video-do-youtube-1.5.0-1-${architecture}.pacman"
```

O pacote pode ser instalado com `pacman`:

```sh
sudo pacman -U "./extrator-de-links-de-video-do-youtube-1.5.0-1-$(uname -m).pacman"
```

O arquivo `.pacman` é um pacote Arch padrão gerado pelo `makepkg` (com extensão
renomeada), não um instalador que incorpora pacotes de uma distribuição.
O pacote declara `electron`, `php` e `yt-dlp` como dependências para que o
`pacman` instale as versões disponíveis nos repositórios da distribuição. Ele
não inclui binários específicos do CachyOS nem dependências compiladas para uma
CPU específica. O ícone do aplicativo aparece no menu e na janela desktop.
Na janela **Sobre**, a verificação seleciona o formato da instalação atual.
Instalações pelo Pacman baixam somente o pacote Pacman e usam a autenticação do
sistema para instalá-lo; instalações AppImage baixam somente o AppImage da
arquitetura correspondente e substituem o arquivo instalado. Após a instalação,
é possível reiniciar o aplicativo para carregar a nova versão.

O antigo instalador `extrator-de-videos-1.0.0-cachyos-x86_64-v3.pacman` é um
bundle específico do CachyOS e não deve ser usado para instalar em outras
distribuições Arch.

## Instaladores multiplataforma

Os instaladores Electron incluem o PHP e o `yt-dlp` junto com o aplicativo.
O PHP para Linux e macOS é compilado a partir do código-fonte oficial do PHP;
o build verifica o SHA-256 publicado pelo PHP. Os binários do `yt-dlp` vêm da
release oficial e também têm seus hashes verificados. Os avisos e licenças
dessas dependências acompanham os runtimes.
Os arquivos `.pacman` em `dist/` são pacotes Arch padrão, incluem os runtimes
e podem ser instalados em distribuições Arch Linux com `pacman -U`.

Instale as dependências npm e escolha os alvos:

```sh
npm ci
npm run dist:linux -- x64
npm run dist:linux -- arm64
npm run dist:flatpak -- x64
npm run dist:flatpak -- arm64
npm run dist:windows -- x64
npm run dist:windows -- arm64
```

Sem informar arquitetura, cada comando Linux/Flatpak/Windows tenta gerar x64
e ARM64. Os arquivos são gravados em `dist/` e incluem versão e arquitetura
no nome. O build requer rede para buscar fontes e binários verificados; o
build Linux ARM64 usa compilação cruzada do PHP e pode ser validado com QEMU.
Flatpak requer `flatpak-builder` e o runtime/SDK Freedesktop 26.08.

Para macOS, execute `npm run dist:mac -- x64` em um host Mac Intel e
`npm run dist:mac -- arm64` em Apple Silicon. O build gera DMG e ZIP com
`macOS` e a arquitetura no nome, por exemplo
`...-1.5.0-macOS-arm64.dmg` e `...-1.5.0-macOS-arm64.zip`. Este host Linux
não produz esses arquivos. Durante a instalação no Windows, o instalador obtém o
Microsoft Visual C++ Redistributable x64 diretamente da Microsoft, verifica a
assinatura digital e instala a versão necessária ao PHP; é preciso ter conexão
à internet e autorizar a elevação pelo UAC. O instalador Windows ARM64 contém
o PHP oficial x64 e depende da camada de emulação x64 do Windows ARM; o
`yt-dlp` e o próprio aplicativo Electron são ARM64.

Para compilar todas as variantes de instaladores pelo GitHub Actions, selecione
**Build desktop installers** na aba **Actions** e clique em **Run workflow**.
Cada alvo gera um artefato separado para Linux, Windows, macOS ou Flatpak, nas
arquiteturas suportadas. Para macOS ARM64, baixe o artefato
`extrator-de-videos-macos-arm64`, com os arquivos DMG e ZIP.

Para executar os testes das funções de idioma, títulos e validação:

```sh
php test/server_test.php
```

Se o binário `yt-dlp` estiver fora do `PATH`, informe o caminho antes de iniciar:

```sh
YT_DLP_BIN=/caminho/para/yt-dlp php -S 127.0.0.1:3000 -t public server.php
```

## Títulos em português

As consultas ao YouTube solicitam metadados em português. Quando o canal ou
criador disponibilizou um título traduzido, ele é usado; se não houver essa
tradução nos metadados do YouTube, o aplicativo preserva o título original.
O aplicativo não transcreve nem traduz o áudio do vídeo.

## Rotas

- `GET /health` — estado do servidor.
- `GET /yt-dlp-version` — versão instalada do `yt-dlp`.
- `POST /fetch` — busca vídeos de canais e envia progresso e lotes de vídeos em NDJSON.
- `POST /fetch-playlist` — busca os vídeos de uma playlist.
