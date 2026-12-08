<!doctype html>
<html lang="id">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="Kelola pengingat, kategori, dan tenggat pribadi dengan Tempo.">
    <meta name="theme-color" content="#f6f7f8">
    <title>Tempo | Reminding You of Important Things</title>
    <link rel="icon" type="image/svg+xml" href="favicon.svg">
    <link rel="apple-touch-icon" href="favicon.svg">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link
        href="https://fonts.googleapis.com/css2?family=Alata&family=Instrument+Sans:wght@400;500;600;700&family=Spline+Sans+Mono:wght@400;500&display=swap"
        rel="stylesheet">
    <link
        href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=block"
        rel="stylesheet">
    <link rel="stylesheet" href="src/output.css?v=<?= filemtime(__DIR__ . '/src/output.css') ?>">
</head>

<body class="bg-light-surface text-light-on-surface font-body antialiased">
    <div id="root"></div>
    <script src="src/utils/tempoUtils.js?v=<?= filemtime(__DIR__ . '/src/utils/tempoUtils.js') ?>"></script>
    <script src="src/main.js?v=<?= filemtime(__DIR__ . '/src/main.js') ?>"></script>
</body>

</html>