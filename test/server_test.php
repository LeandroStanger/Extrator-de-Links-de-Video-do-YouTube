<?php
declare(strict_types=1);

require_once __DIR__ . '/../server.php';

function expectSame(mixed $expected, mixed $actual, string $case): void
{
    if ($expected !== $actual) {
        throw new RuntimeException(
            "{$case}: esperado " . var_export($expected, true) . ', recebido ' . var_export($actual, true)
        );
    }
}

$translationKeys = array_keys(loadAppTranslations()['pt']);
sort($translationKeys);
foreach (['en', 'es'] as $language) {
    $languageKeys = array_keys(loadAppTranslations()[$language]);
    sort($languageKeys);
    expectSame($translationKeys, $languageKeys, "Mantém as chaves de tradução completas em {$language}");
}

expectSame('pt', normalizeLanguage('pt-BR'), 'Normaliza locale português');
expectSame(null, normalizeLanguage('português'), 'Rejeita locale inválido');
expectSame('pt', detectVideoLanguage(['original_language' => 'pt-BR'], 'Título'), 'Usa idioma dos metadados');
expectSame('pt', detectVideoLanguage([], 'Como você aprende programação?'), 'Detecta português no título');
expectSame('tecnologia', inferSubject('Introdução à programação'), 'Classifica assunto em português');
expectSame('Episódio 2', cleanVideoTitle('01. Playlist - Episódio 2', 'Playlist'), 'Limpa prefixo da playlist');
expectSame('Episódio especial', cleanVideoTitle('Playlist Episódio especial', 'Playlist'), 'Limpa título sem separador');
expectSame(null, cleanVideoTitle('Playlist', 'Playlist'), 'Remove título duplicado da playlist');
expectSame(true, isPrivateVideo(['availability' => 'private', 'title' => 'Vídeo restrito']), 'Detecta vídeo privado pelos metadados');
expectSame(true, isPrivateVideo(['title' => '[Private video]']), 'Detecta marcador de vídeo privado');
expectSame(false, isPrivateVideo(['availability' => 'public', 'title' => 'Vídeo público']), 'Mantém vídeos públicos');
$originalAcceptLanguage = $_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? null;
try {
    $_SERVER['HTTP_ACCEPT_LANGUAGE'] = 'en';
    expectSame('Route not found.', localizeServerMessage('Rota não encontrada.'), 'Traduz erros para inglês');
    expectSame('Searching channel 1 of 2: https://youtube.com/@test', serverText(
        'fetchingChannel',
        ['current' => 1, 'total' => 2, 'url' => 'https://youtube.com/@test']
    ), 'Traduz progresso para inglês');
    $_SERVER['HTTP_ACCEPT_LANGUAGE'] = 'es-MX';
    expectSame('Ruta no encontrada.', localizeServerMessage('Rota não encontrada.'), 'Traduz erros para espanhol');
} finally {
    if ($originalAcceptLanguage === null) {
        unset($_SERVER['HTTP_ACCEPT_LANGUAGE']);
    } else {
        $_SERVER['HTTP_ACCEPT_LANGUAGE'] = $originalAcceptLanguage;
    }
}
expectSame('www.youtube.com', youtubeHost('https://www.youtube.com/playlist?list=abc'), 'Aceita domínio oficial');
expectSame(null, youtubeHost('https://youtube.com.evil.example/@canal'), 'Rejeita domínio parecido');
expectSame(true, isValidChannelUrl('UC12345'), 'Aceita ID de canal');
expectSame(false, isValidChannelUrl('javascript:alert(1)'), 'Rejeita esquema não HTTP');
expectSame(false, array_key_exists('language', videoFromMetadata(['title' => 'Hello World'])), 'Omite idioma não detectado');
expectSame(
    'https://www.youtube.com/watch?v=abc',
    videoFromMetadata(['title' => 'Vídeo', 'id' => 'abc', 'url' => 'https://www.youtube.com/watch?v=abc'])['url'],
    'Usa URL plana da playlist'
);

$originalBinary = getenv('YT_DLP_BIN');
putenv('YT_DLP_BIN=' . PHP_BINARY);
try {
    $lineLengths = [];
    runYtDlp(
        ['-r', 'fwrite(STDOUT, str_repeat("x", 250000) . "\nlast");'],
        static function (string $line) use (&$lineLengths): void {
            $lineLengths[] = strlen($line);
        }
    );
    expectSame([250000, 4], $lineLengths, 'Processa linhas em blocos sem copiar toda a saída');

    $largeLineLength = 0;
    runYtDlp(
        ['-r', 'fwrite(STDOUT, str_repeat("x", 6 * 1024 * 1024));'],
        static function (string $line) use (&$largeLineLength): void {
            $largeLineLength = strlen($line);
        }
    );
    expectSame(6 * 1024 * 1024, $largeLineLength, 'Aceita registro maior que 4 MiB');
} finally {
    putenv($originalBinary === false ? 'YT_DLP_BIN' : 'YT_DLP_BIN=' . $originalBinary);
}

$fakeYtDlp = tempnam(sys_get_temp_dir(), 'extrator-yt-dlp-test-');
if ($fakeYtDlp === false) {
    throw new RuntimeException('Não foi possível criar o executável falso do yt-dlp.');
}

try {
    $playlistEntries = [
        [
            'availability' => 'private',
            'duration' => 300,
            'id' => 'private-id',
            'playlist_title' => 'Playlist teste',
            'title' => 'Vídeo privado sem marcador',
            'url' => 'https://www.youtube.com/watch?v=private-id',
        ],
        [
            'duration' => 600,
            'id' => 'placeholder-id',
            'playlist_title' => 'Playlist teste',
            'title' => '[Private video]',
            'url' => 'https://www.youtube.com/watch?v=placeholder-id',
        ],
        [
            'duration' => 120,
            'id' => 'public-id',
            'playlist_title' => 'Playlist teste',
            'title' => 'Vídeo público',
            'url' => 'https://www.youtube.com/watch?v=public-id',
        ],
    ];
    $fakeScript = "#!/bin/sh\n";
    foreach ($playlistEntries as $entry) {
        $fakeScript .= "printf '%s\\n' " . escapeshellarg(json_encode($entry, JSON_THROW_ON_ERROR)) . "\n";
    }
    if (file_put_contents($fakeYtDlp, $fakeScript) === false || !chmod($fakeYtDlp, 0700)) {
        throw new RuntimeException('Não foi possível preparar o executável falso do yt-dlp.');
    }

    putenv('YT_DLP_BIN=' . $fakeYtDlp);
    $playlist = extractPlaylistVideos('https://www.youtube.com/playlist?list=test');
    expectSame(
        ['https://www.youtube.com/watch?v=public-id'],
        array_column($playlist['videos'], 'url'),
        'Não lista links de vídeos privados na playlist'
    );
    expectSame('2min', $playlist['duration'], 'Não soma a duração de vídeos privados');
} finally {
    putenv($originalBinary === false ? 'YT_DLP_BIN' : 'YT_DLP_BIN=' . $originalBinary);
    unlink($fakeYtDlp);
}

echo "Testes PHP concluídos com sucesso.\n";
