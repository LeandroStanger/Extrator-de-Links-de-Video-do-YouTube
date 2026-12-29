<?php
declare(strict_types=1);

const YOUTUBE_EXTRACTOR_ARGS = 'youtube:lang=pt;youtube:player_client=web,default';

function requestLanguage(): string
{
    $header = (string) ($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? 'pt');
    $language = strtolower(substr(trim(explode(',', $header)[0]), 0, 2));
    return in_array($language, ['en', 'es'], true) ? $language : 'pt';
}

function loadAppTranslations(): array
{
    static $translations = null;
    if ($translations !== null) {
        return $translations;
    }

    $translations = [];
    foreach (['pt', 'en', 'es'] as $language) {
        $path = __DIR__ . '/public/locales/' . $language . '.json';
        $json = file_get_contents($path);
        if ($json === false) {
            throw new RuntimeException("Não foi possível ler public/locales/{$language}.json.");
        }
        $translations[$language] = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    }
    if (!is_array($translations) ||
        !is_array($translations['pt'] ?? null) ||
        !is_array($translations['en'] ?? null) ||
        !is_array($translations['es'] ?? null)) {
        throw new RuntimeException('public/locales/ deve conter os arquivos pt.json, en.json e es.json.');
    }
    return $translations;
}

function serverText(string $key, array $values = []): string
{
    $translations = loadAppTranslations();
    $translationKey = 'server_' . $key;
    $message = $translations[requestLanguage()][$translationKey]
        ?? $translations['pt'][$translationKey]
        ?? $key;
    foreach ($values as $name => $value) {
        $message = str_replace('{' . $name . '}', (string) $value, $message);
    }
    return $message;
}

function localizeServerMessage(string $message): string
{
    if (requestLanguage() === 'pt') {
        return $message;
    }

    $messageKeys = [
        'A requisição está vazia ou excede o limite permitido.' => 'requestTooLarge',
        'Envie os dados em formato JSON válido.' => 'invalidJson',
        'Nenhum vídeo encontrado. Verifique as URLs e abas.' => 'noChannelVideos',
        'yt-dlp não encontrado. Instale o yt-dlp e tente novamente.' => 'ytdlpMissing',
        'Forneça uma URL válida do YouTube.' => 'invalidYouTubeUrl',
        'Use uma URL de playlist do YouTube com o parâmetro "list".' => 'playlistListRequired',
        'Nenhum vídeo encontrado na playlist.' => 'playlistNoVideos',
        'Envie pelo menos um canal com URL e aba.' => 'channelsRequired',
        'Nenhuma URL válida do YouTube foi fornecida.' => 'noValidChannel',
        'Rota não encontrada.' => 'routeNotFound',
    ];
    if (isset($messageKeys[$message])) {
        return serverText($messageKeys[$message]);
    }

    $playlistErrorPrefix = 'Não foi possível extrair a playlist. ';
    if (str_starts_with($message, $playlistErrorPrefix)) {
        return serverText('playlistExtractError') . substr($message, strlen($playlistErrorPrefix));
    }
    return $message;
}

/**
 * Run yt-dlp on Windows without stream_select(), which cannot reliably monitor
 * process pipes on that platform.
 *
 * @return array{stdout:string,stderr:string,code:int}
 */
function runYtDlpOnWindows(array $args, ?callable $onLine, bool $allowNonZeroExitCode): array
{
    $stderrFile = tempnam(sys_get_temp_dir(), 'extrator-yt-dlp-');
    if ($stderrFile === false) {
        throw new RuntimeException('Não foi possível criar o arquivo temporário de erros do yt-dlp.');
    }

    $pipes = [];
    $process = proc_open(
        [getenv('YT_DLP_BIN') ?: 'yt-dlp', ...$args],
        [
            0 => ['file', 'NUL', 'r'],
            1 => ['pipe', 'w'],
            2 => ['file', $stderrFile, 'w'],
        ],
        $pipes,
        __DIR__,
        null,
        ['bypass_shell' => true]
    );
    if (!is_resource($process)) {
        unlink($stderrFile);
        throw new RuntimeException('Não foi possível iniciar o yt-dlp.');
    }

    $stdout = '';
    $pendingLineParts = [];
    $terminateProcess = static function () use ($process, &$pipes, $stderrFile): void {
        proc_terminate($process);
        foreach ($pipes as $pipe) {
            if (is_resource($pipe)) {
                fclose($pipe);
            }
        }
        proc_close($process);
        if (file_exists($stderrFile)) {
            unlink($stderrFile);
        }
    };

    try {
        while (!feof($pipes[1])) {
            $chunk = fread($pipes[1], 8192);
            if ($chunk === false) {
                throw new RuntimeException('Falha ao ler a saída do yt-dlp.');
            }
            if ($chunk !== '') {
                if ($onLine === null) {
                    $stdout .= $chunk;
                    if (strlen($stdout) > 2 * 1024 * 1024) {
                        throw new RuntimeException('A resposta do yt-dlp excedeu o limite permitido.');
                    }
                } else {
                    $offset = 0;
                    while (($newline = strpos($chunk, "\n", $offset)) !== false) {
                        $part = substr($chunk, $offset, $newline - $offset);
                        if ($part !== '') {
                            $pendingLineParts[] = $part;
                        }
                        $line = trim(implode('', $pendingLineParts));
                        $pendingLineParts = [];
                        if ($line !== '') {
                            $onLine($line);
                        }
                        $offset = $newline + 1;
                    }
                    $part = substr($chunk, $offset);
                    if ($part !== '') {
                        $pendingLineParts[] = $part;
                    }
                }
            }

            clearstatcache(true, $stderrFile);
            $stderrSize = filesize($stderrFile);
            if ($stderrSize !== false && $stderrSize > 16 * 1024 * 1024) {
                throw new RuntimeException('A saída de erros do yt-dlp excedeu o limite permitido.');
            }
        }

        if ($pendingLineParts !== [] && $onLine !== null) {
            $line = trim(implode('', $pendingLineParts));
            if ($line !== '') {
                $onLine($line);
            }
        }
        fclose($pipes[1]);
        $status = proc_get_status($process);
        $closeCode = proc_close($process);
    } catch (Throwable $error) {
        $terminateProcess();
        throw $error;
    }

    $stderrContents = file_get_contents($stderrFile);
    if ($stderrContents === false) {
        unlink($stderrFile);
        throw new RuntimeException('Não foi possível ler os erros do yt-dlp.');
    }
    $stderr = substr($stderrContents, -1024 * 1024);
    if (!unlink($stderrFile)) {
        throw new RuntimeException('Não foi possível remover o arquivo temporário de erros do yt-dlp.');
    }

    $exitCode = $status['exitcode'] >= 0 ? $status['exitcode'] : $closeCode;
    if ($exitCode !== 0 && !$allowNonZeroExitCode) {
        $details = trim($stderr);
        throw new RuntimeException(
            'yt-dlp terminou com código ' . $exitCode . ($details !== '' ? ': ' . $details : '')
        );
    }

    return ['stdout' => $stdout, 'stderr' => $stderr, 'code' => $exitCode];
}

/**
 * Run yt-dlp without a shell and stream its output line by line.
 *
 * @return array{stdout:string,stderr:string,code:int}
 */
function runYtDlp(array $args, ?callable $onLine = null, bool $allowNonZeroExitCode = false): array
{
    if (PHP_OS_FAMILY === 'Windows') {
        return runYtDlpOnWindows($args, $onLine, $allowNonZeroExitCode);
    }

    $command = [getenv('YT_DLP_BIN') ?: 'yt-dlp', ...$args];
    $pipes = [];
    $process = proc_open($command, [
        0 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'r'],
        1 => ['pipe', 'w'],
        2 => ['pipe', 'w'],
    ], $pipes, __DIR__, null, ['bypass_shell' => true]);

    if (!is_resource($process)) {
        throw new RuntimeException('Não foi possível iniciar o yt-dlp.');
    }

    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $stdout = '';
    $stderr = '';
    $openPipes = [1 => $pipes[1], 2 => $pipes[2]];
    $pendingLineParts = [];
    $terminateProcess = static function () use ($process, &$openPipes): void {
        proc_terminate($process);
        foreach ($openPipes as $pipe) {
            if (is_resource($pipe)) {
                fclose($pipe);
            }
        }
        $openPipes = [];
        proc_close($process);
    };

    while ($openPipes !== []) {
        $read = array_values($openPipes);
        $write = null;
        $except = null;
        $ready = stream_select($read, $write, $except, 1);
        if ($ready === false) {
            $terminateProcess();
            throw new RuntimeException('Falha ao ler a saída do yt-dlp.');
        }

        foreach ($read as $stream) {
            $pipeNumber = $stream === $pipes[1] ? 1 : 2;
            $chunk = fread($stream, 8192);
            if ($chunk !== false && $chunk !== '') {
                if ($pipeNumber === 1) {
                    if ($onLine === null) {
                        $stdout .= $chunk;
                        if (strlen($stdout) > 2 * 1024 * 1024) {
                            $terminateProcess();
                            throw new RuntimeException('A resposta do yt-dlp excedeu o limite permitido.');
                        }
                    } else {
                        $offset = 0;
                        while (($newline = strpos($chunk, "\n", $offset)) !== false) {
                            $part = substr($chunk, $offset, $newline - $offset);
                            if ($part !== '') {
                                $pendingLineParts[] = $part;
                            }
                            $line = implode('', $pendingLineParts);
                            $pendingLineParts = [];
                            $line = trim($line);
                            if ($line !== '') {
                                $onLine($line);
                            }
                            $offset = $newline + 1;
                        }
                        $part = substr($chunk, $offset);
                        if ($part !== '') {
                            $pendingLineParts[] = $part;
                        }
                    }
                } else {
                    $stderr = substr($stderr . $chunk, -1024 * 1024);
                }
            }

            if (feof($stream)) {
                if ($pipeNumber === 1 && $pendingLineParts !== [] && $onLine !== null) {
                    $line = trim(implode('', $pendingLineParts));
                    $pendingLineParts = [];
                    if ($line !== '') {
                        $onLine($line);
                    }
                }
                fclose($stream);
                unset($openPipes[$pipeNumber]);
            }
        }
    }

    $status = proc_get_status($process);
    $closeCode = proc_close($process);
    $exitCode = $status['exitcode'] >= 0 ? $status['exitcode'] : $closeCode;
    if ($exitCode !== 0 && !$allowNonZeroExitCode) {
        $details = trim($stderr);
        throw new RuntimeException(
            'yt-dlp terminou com código ' . $exitCode . ($details !== '' ? ': ' . $details : '')
        );
    }

    return ['stdout' => $stdout, 'stderr' => $stderr, 'code' => $exitCode];
}

function normalizeLanguage(mixed $language): ?string
{
    if (!is_string($language) || trim($language) === '') {
        return null;
    }

    $code = strtolower((string) preg_split('/[-_]/', trim($language))[0]);
    return preg_match('/^[a-z]{2,3}$/', $code) === 1 ? $code : null;
}

function lowercase(string $value): string
{
    return function_exists('mb_strtolower') ? mb_strtolower($value, 'UTF-8') : strtolower($value);
}

function detectVideoLanguage(array $video, string $title): ?string
{
    foreach (['original_language', 'language'] as $key) {
        $language = normalizeLanguage($video[$key] ?? null);
        if ($language !== null) {
            return $language;
        }
    }

    $formats = $video['formats'] ?? [];
    if (is_array($formats)) {
        usort($formats, static fn(array $a, array $b): int =>
            (int) ($b['language_preference'] ?? 0) <=> (int) ($a['language_preference'] ?? 0)
        );
        foreach ($formats as $format) {
            if (is_array($format) && ($format['acodec'] ?? 'none') !== 'none') {
                $language = normalizeLanguage($format['language'] ?? null);
                if ($language !== null) {
                    return $language;
                }
            }
        }
    }

    if (preg_match('/[ãõç]|\b(você|vocês|não|estão|também|português)\b/iu', $title) === 1) {
        return 'pt';
    }
    if (preg_match('/[ñ¿¡]|\b(usted|ustedes|español|están|también|cómo|qué)\b/iu', $title) === 1) {
        return 'es';
    }
    if (preg_match('/\b(the|and|with|what|when|where|why|how|english)\b/i', $title) === 1) {
        return 'en';
    }
    return null;
}

function inferSubject(string $title): string
{
    $keywords = [
        'literatura' => ['literatura', 'livro', 'romance', 'conto', 'poesia', 'clássico', 'escritor', 'autor'],
        'religiao' => ['religião', 'quaresma', 'santo', 'deus', 'fé', 'igreja', 'cristão'],
        'filosofia' => ['filosofia', 'pensamento', 'ética', 'moral', 'existência'],
        'cinema' => ['cinema', 'filme', 'série', 'netflix', 'apple tv'],
        'educacao' => ['educação', 'ensino', 'aprender', 'escola', 'professor'],
        'economia' => ['economia', 'finanças', 'mercado', 'investimento'],
        'politica' => ['política', 'governo', 'eleição', 'poder'],
        'negocios' => ['negócios', 'empresa', 'startup', 'marketing'],
        'autoajuda' => ['autoajuda', 'motivação', 'desenvolvimento pessoal', 'hábito'],
        'psicologia' => ['psicologia', 'mente', 'comportamento', 'emoção'],
        'tecnologia' => ['tecnologia', 'programação', 'software', 'linux', 'docker', 'ia'],
        'saude' => ['saúde', 'bem-estar', 'medicina', 'doença'],
        'arte' => ['arte', 'pintura', 'música', 'teatro'],
        'games' => ['games', 'jogo', 'videogame'],
        'viagem' => ['viagem', 'turismo'],
        'entretenimento' => ['entretenimento', 'humor', 'comédia'],
        'ciencia' => ['ciência', 'pesquisa', 'descoberta', 'física'],
    ];

    $normalizedTitle = lowercase($title);
    foreach ($keywords as $subject => $terms) {
        foreach ($terms as $term) {
            if (str_contains($normalizedTitle, $term)) {
                return $subject;
            }
        }
    }
    return 'outros';
}

function cleanVideoTitle(string $rawTitle, string $playlistTitle): ?string
{
    $title = trim((string) preg_replace('/^\d+[\.\-:]\s*/u', '', $rawTitle));
    if (lowercase($title) === lowercase($playlistTitle)) {
        return null;
    }

    $escapedPlaylist = preg_quote($playlistTitle, '/');
    $title = (string) preg_replace('/^' . $escapedPlaylist . '\s*[-:|–]\s*/iu', '', $title, 1);
    if (str_starts_with(lowercase($title), lowercase($playlistTitle))) {
        $remainder = trim(substr($title, strlen($playlistTitle)));
        $title = (string) preg_replace('/^[-:|–]\s*/u', '', $remainder, 1);
    }
    if (lowercase($title) === lowercase($playlistTitle)) {
        return null;
    }
    return trim($title) === '' ? null : trim($title);
}

function youtubeHost(string $url): ?string
{
    $parts = parse_url($url);
    if (!is_array($parts) || !in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true)) {
        return null;
    }
    $host = strtolower($parts['host'] ?? '');
    return in_array($host, ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'], true)
        ? $host
        : null;
}

function isValidChannelUrl(string $url): bool
{
    if (preg_match('/^UC[A-Za-z0-9_-]{5,}$/', $url) === 1) {
        return true;
    }
    return youtubeHost($url) !== null;
}

function isPrivateVideo(array $video): bool
{
    $availability = $video['availability'] ?? null;
    if (is_string($availability) && strtolower(trim($availability)) === 'private') {
        return true;
    }
    if (($video['is_private'] ?? false) === true) {
        return true;
    }

    $title = $video['title'] ?? null;
    return is_string($title) &&
        preg_match('/^(?:private video|\[\s*private video\s*\])$/iu', trim($title)) === 1;
}

function videoFromMetadata(array $video, string $type = 'video'): array
{
    $title = trim((string) ($video['title'] ?? '')) ?: serverText('untitledVideo');
    $id = (string) ($video['id'] ?? '');
    $result = [
        'title' => $title,
        'url' => (string) ($video['webpage_url'] ?? $video['original_url'] ?? $video['url'] ?? ''),
        'thumbnail' => (string) ($video['thumbnail'] ?? ($id !== '' ? "https://i.ytimg.com/vi/{$id}/hqdefault.jpg" : '')),
        'type' => $type,
        'subject' => inferSubject($title),
    ];
    $language = detectVideoLanguage($video, $title);
    if ($language !== null) {
        $result['language'] = $language;
    }
    return $result;
}

/**
 * @return array{title:string,duration:string,videos:list<array<string,mixed>>}
 */
function extractPlaylistVideos(string $playlistUrl): array
{
    $playlistTitle = serverText('untitledPlaylist');
    $totalSeconds = 0;
    $videos = [];
    $videoIndex = 0;
    $result = runYtDlp([
        '--ignore-config', '--flat-playlist', '--dump-json', '--no-warnings',
        '--ignore-errors', '--skip-download', '--extractor-args', YOUTUBE_EXTRACTOR_ARGS,
        '--', $playlistUrl,
    ], static function (string $line) use (&$playlistTitle, &$totalSeconds, &$videos, &$videoIndex): void {
        $video = json_decode($line, true);
        if (!is_array($video)) {
            return;
        }
        if (isPrivateVideo($video)) {
            return;
        }

        $videoIndex++;
        $totalSeconds += (int) ($video['duration'] ?? 0);
        if ($playlistTitle === serverText('untitledPlaylist')) {
            $playlistTitle = trim((string) ($video['playlist_title'] ?? '')) ?: $playlistTitle;
        }
        $rawTitle = trim((string) ($video['title'] ?? 'Sem título'));
        if ($playlistTitle === serverText('untitledPlaylist') && $videoIndex === 1) {
            $baseTitle = trim((string) preg_replace('/^\d+[\.\-:]\s*/u', '', $rawTitle));
            $playlistTitle = $baseTitle !== '' ? $baseTitle : $rawTitle;
        }

        $title = cleanVideoTitle($rawTitle, $playlistTitle) ?? serverText('videoNumber', ['number' => $videoIndex]);
        $mapped = videoFromMetadata($video);
        $mapped['title'] = $title;
        $mapped['subject'] = inferSubject($title);
        $videos[] = $mapped;
    }, true);

    if ($result['code'] !== 0) {
        error_log('yt-dlp terminou com código ' . $result['code'] . ' durante a extração da playlist.');
    }

    $hours = intdiv($totalSeconds, 3600);
    $minutes = intdiv($totalSeconds % 3600, 60);
    $duration = $hours > 0 ? "{$hours}h {$minutes}min" : "{$minutes}min";
    return ['title' => $playlistTitle, 'duration' => $duration, 'videos' => $videos];
}

function sendJson(array $data, int $status = 200): never
{
    if (isset($data['error']) && is_string($data['error'])) {
        $data['error'] = localizeServerMessage($data['error']);
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function sendEvent(array $event): void
{
    if (isset($event['error']) && is_string($event['error'])) {
        $event['error'] = localizeServerMessage($event['error']);
    }
    echo json_encode($event, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
    if (ob_get_level() > 0) {
        ob_flush();
    }
    flush();
}

function readRequestBody(): array
{
    $rawBody = file_get_contents('php://input');
    if ($rawBody === false || strlen($rawBody) > 2 * 1024 * 1024) {
        sendJson(['error' => 'A requisição está vazia ou excede o limite permitido.'], 413);
    }
    $data = json_decode($rawBody, true);
    if (!is_array($data)) {
        sendJson(['error' => 'Envie os dados em formato JSON válido.'], 400);
    }
    return $data;
}

function processChannelFetch(array $channels): never
{
    header('Content-Type: application/x-ndjson; charset=utf-8');
    header('Cache-Control: no-cache, no-transform');
    header('X-Accel-Buffering: no');
    while (ob_get_level() > 0) {
        ob_end_flush();
    }

    $videoCount = 0;
    $seenUrls = [];
    $videoBatch = [];
    $flushVideoBatch = static function () use (&$videoBatch): void {
        if ($videoBatch === []) {
            return;
        }
        sendEvent(['type' => 'videos', 'videos' => $videoBatch]);
        $videoBatch = [];
    };
    $addVideo = static function (array $video) use (
        &$videoCount,
        &$seenUrls,
        &$videoBatch,
        $flushVideoBatch
    ): void {
        $url = (string) ($video['url'] ?? '');
        if ($url === '' || isset($seenUrls[$url])) {
            return;
        }
        $seenUrls[$url] = true;
        $videoCount++;
        $videoBatch[] = $video;
        if (count($videoBatch) >= 25) {
            $flushVideoBatch();
        }
    };
    $totalChannels = count($channels);
    $typeMap = ['videos' => 'video', 'live' => 'live', 'shorts' => 'short', 'podcasts' => 'podcast'];
    $tabSuffixMap = ['videos' => '/videos', 'live' => '/streams', 'shorts' => '/shorts', 'podcasts' => '/podcasts'];

    foreach ($channels as $channelIndex => $channel) {
        $url = trim((string) $channel['url']);
        $tab = $channel['tab'];
        $currentChannel = $channelIndex + 1;
        $basePercent = (int) floor($channelIndex / $totalChannels * 100);
        sendEvent([
            'type' => 'progress',
            'detail' => serverText('fetchingChannel', [
                'current' => $currentChannel,
                'total' => $totalChannels,
                'url' => $url,
            ]),
            'percent' => $basePercent,
            'videoCount' => $videoCount,
        ]);

        if (preg_match('/^UC[A-Za-z0-9_-]{5,}$/', $url) === 1) {
            $url = 'https://www.youtube.com/channel/' . $url;
        }
        $url = (string) preg_replace('~/(videos|live|streams|shorts|podcasts|playlists)/?$~', '', $url);
        $type = $typeMap[$tab];

        $addVideos = static function (array $videos) use (
            $addVideo,
            &$videoCount,
            $channelIndex,
            $totalChannels,
            $currentChannel,
            $basePercent
        ): void {
            foreach ($videos as $video) {
                $addVideo($video);
            }
            sendEvent([
                'type' => 'progress',
                'detail' => serverText('channelProgress', [
                    'current' => $currentChannel,
                    'total' => $totalChannels,
                    'count' => $videoCount,
                ]),
                'percent' => $basePercent,
                'videoCount' => $videoCount,
            ]);
        };

        if ($tab === 'podcasts') {
            $items = [];
            try {
                runYtDlp([
                    '--flat-playlist', '--dump-json', '--no-warnings', '--ignore-errors',
                    '--extractor-args', YOUTUBE_EXTRACTOR_ARGS, '--', $url . '/podcasts',
                ], static function (string $line) use (&$items): void {
                    $item = json_decode($line, true);
                    if (is_array($item)) {
                        $items[] = $item;
                    }
                }, true);
            } catch (Throwable $error) {
                error_log('Falha ao buscar podcasts: ' . $error->getMessage());
            }

            if ($items === []) {
                try {
                    runYtDlp([
                        '--flat-playlist', '--dump-json', '--no-warnings', '--ignore-errors',
                        '--extractor-args', YOUTUBE_EXTRACTOR_ARGS, '--', $url . '/playlists',
                    ], static function (string $line) use (&$items): void {
                        $item = json_decode($line, true);
                        if (is_array($item) && stripos((string) ($item['title'] ?? ''), 'podcast') !== false) {
                            $items[] = $item;
                        }
                    }, true);
                } catch (Throwable $error) {
                    error_log('Falha ao localizar playlists de podcast: ' . $error->getMessage());
                }
            }

            foreach ($items as $item) {
                if (isset($item['playlist_id']) || isset($item['playlist_title']) ||
                    stripos((string) ($item['title'] ?? ''), 'playlist') !== false) {
                    $playlistUrl = (string) ($item['webpage_url'] ?? $item['url'] ?? '');
                    if ($playlistUrl === '' && !empty($item['id'])) {
                        $playlistUrl = 'https://www.youtube.com/playlist?list=' . rawurlencode((string) $item['id']);
                    }
                    if ($playlistUrl !== '' && youtubeHost($playlistUrl) !== null) {
                        try {
                            $playlist = extractPlaylistVideos($playlistUrl);
                            $addVideos(array_map(static function (array $video) use ($type): array {
                                $video['type'] = $type;
                                return $video;
                            }, $playlist['videos']));
                        } catch (Throwable $error) {
                            error_log('Falha ao extrair playlist de podcast: ' . $error->getMessage());
                        }
                    }
                } else {
                    if (!isPrivateVideo($item)) {
                        $addVideos([videoFromMetadata($item, $type)]);
                    }
                }
            }
        } else {
            $feedUrl = $url . $tabSuffixMap[$tab];
            try {
                $result = runYtDlp([
                    '--flat-playlist', '--dump-json', '--no-warnings', '--ignore-errors',
                    '--extractor-args', YOUTUBE_EXTRACTOR_ARGS, '--', $feedUrl,
                ], static function (string $line) use ($addVideo, $type): void {
                    $video = json_decode($line, true);
                    if (is_array($video) && !isPrivateVideo($video)) {
                        $addVideo(videoFromMetadata($video, $type));
                    }
                }, true);
                if ($result['code'] !== 0) {
                    error_log("yt-dlp terminou com código {$result['code']} ao buscar {$feedUrl}.");
                }
            } catch (Throwable $error) {
                error_log("Falha ao extrair {$feedUrl}: " . $error->getMessage());
            }
        }

        sendEvent([
            'type' => 'progress',
            'detail' => serverText('channelDone', [
                'current' => $currentChannel,
                'total' => $totalChannels,
                'count' => $videoCount,
            ]),
            'percent' => (int) floor(($channelIndex + 1) / $totalChannels * 100),
            'videoCount' => $videoCount,
        ]);
    }

    $flushVideoBatch();

    if ($videoCount === 0) {
        sendEvent(['type' => 'error', 'error' => 'Nenhum vídeo encontrado. Verifique as URLs e abas.']);
        exit;
    }
    sendEvent(['type' => 'done']);
    exit;
}

if (PHP_SAPI === 'cli-server' || (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') ?: '') === __FILE__) {
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
    error_log(sprintf('[%s] %s %s', gmdate('c'), $method, $path));

    if ($method === 'GET') {
        if ($path === '/.well-known/appspecific/com.chrome.devtools.json') {
            http_response_code(204);
            exit;
        }

        $rootLicenseFiles = [
            '/LICENSE.en.txt' => 'LICENSE.en.txt',
            '/LICENSE.pt-br.txt' => 'LICENSE.pt-br.txt',
            '/LICENSE.es.txt' => 'LICENSE.es.txt',
        ];
        if (isset($rootLicenseFiles[$path])) {
            $licenseFile = __DIR__ . DIRECTORY_SEPARATOR . $rootLicenseFiles[$path];
            if (!is_file($licenseFile) || !is_readable($licenseFile)) {
                http_response_code(404);
                exit;
            }
            header('Content-Type: text/plain; charset=utf-8');
            readfile($licenseFile);
            exit;
        }

        $publicDirectory = realpath(__DIR__ . '/public');
        $staticFile = $publicDirectory === false
            ? false
            : realpath($publicDirectory . DIRECTORY_SEPARATOR . ltrim(rawurldecode($path), '/'));
        if (
            $publicDirectory !== false &&
            $staticFile !== false &&
            is_file($staticFile) &&
            str_starts_with($staticFile, $publicDirectory . DIRECTORY_SEPARATOR)
        ) {
            $mimeTypes = [
                'html' => 'text/html; charset=utf-8',
                'css' => 'text/css; charset=utf-8',
                'js' => 'application/javascript; charset=utf-8',
                'json' => 'application/json; charset=utf-8',
                'txt' => 'text/plain; charset=utf-8',
                'svg' => 'image/svg+xml',
                'png' => 'image/png',
                'jpg' => 'image/jpeg',
                'jpeg' => 'image/jpeg',
                'ico' => 'image/x-icon',
            ];
            $extension = strtolower(pathinfo($staticFile, PATHINFO_EXTENSION));
            header('Content-Type: ' . ($mimeTypes[$extension] ?? 'application/octet-stream'));
            readfile($staticFile);
            exit;
        }
    }

    if ($method === 'GET' && $path === '/health') {
        sendJson(['status' => 'ok', 'timestamp' => gmdate('c')]);
    }

    if ($method === 'GET' && $path === '/yt-dlp-version') {
        try {
            $version = runYtDlp(['--version'])['stdout'];
            sendJson(['version' => trim($version)]);
        } catch (Throwable $error) {
            error_log('yt-dlp não encontrado: ' . $error->getMessage());
            sendJson(['error' => 'yt-dlp não encontrado. Instale o yt-dlp e tente novamente.'], 500);
        }
    }

    if ($method === 'POST' && $path === '/fetch-playlist') {
        $request = readRequestBody();
        $url = trim((string) ($request['playlistUrl'] ?? ''));
        if ($url === '' || youtubeHost($url) === null) {
            sendJson(['error' => 'Forneça uma URL válida do YouTube.'], 400);
        }
        parse_str((string) (parse_url($url, PHP_URL_QUERY) ?? ''), $query);
        if (empty($query['list'])) {
            sendJson(['error' => 'Use uma URL de playlist do YouTube com o parâmetro "list".'], 400);
        }
        try {
            $result = extractPlaylistVideos($url);
            if ($result['videos'] === []) {
                sendJson(['error' => 'Nenhum vídeo encontrado na playlist.'], 404);
            }
            sendJson($result);
        } catch (Throwable $error) {
            error_log('Erro ao extrair playlist: ' . $error->getMessage());
            sendJson(['error' => 'Não foi possível extrair a playlist. ' . $error->getMessage()], 500);
        }
    }

    if ($method === 'POST' && $path === '/fetch') {
        $request = readRequestBody();
        $submittedChannels = $request['channels'] ?? null;
        if (!is_array($submittedChannels) || $submittedChannels === []) {
            sendJson(['error' => 'Envie pelo menos um canal com URL e aba.'], 400);
        }
        $channels = [];
        $validTabs = ['videos', 'live', 'shorts', 'podcasts'];
        foreach ($submittedChannels as $channel) {
            if (!is_array($channel)) {
                continue;
            }
            $url = trim((string) ($channel['url'] ?? ''));
            $tab = (string) ($channel['tab'] ?? 'videos');
            if ($url !== '' && isValidChannelUrl($url) && in_array($tab, $validTabs, true)) {
                $channels[] = ['url' => $url, 'tab' => $tab];
            }
        }
        if ($channels === []) {
            sendJson(['error' => 'Nenhuma URL válida do YouTube foi fornecida.'], 400);
        }
        processChannelFetch($channels);
    }

    if ($method === 'GET' && $path === '/') {
        readfile(__DIR__ . '/public/index.html');
        exit;
    }

    sendJson(['error' => 'Rota não encontrada.'], 404);
}
