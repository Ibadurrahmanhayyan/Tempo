<?php
declare(strict_types=1);

$app = require __DIR__ . '/../config/app.php';
$db = require __DIR__ . '/../config/database.php';
date_default_timezone_set('UTC');
ini_set('session.use_strict_mode', '1');
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_samesite', 'Lax');
session_name($app['session_name']);
$scriptPath = str_replace('\\', '/', $_SERVER['SCRIPT_NAME'] ?? '/');
$appBasePath = rtrim(dirname(dirname($scriptPath)), '/');
$sessionCookiePath = $appBasePath === '' ? '/' : $appBasePath . '/';
$isHttps = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
ini_set('session.cookie_secure', $isHttps ? '1' : '0');
session_set_cookie_params($app['session_lifetime'], $sessionCookiePath, '', $isHttps, true);
if (session_status() !== PHP_SESSION_ACTIVE) session_start();

$dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $db['host'], $db['port'], $db['database']);
$pdo = new PDO($dsn, $db['username'], $db['password'], [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
]);

function json_response(array $body, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function request_json(): array {
    $body = json_decode(file_get_contents('php://input'), true);
    return is_array($body) ? $body : [];
}
function require_post(): void {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') json_response(['error' => 'Method not allowed'], 405);
}
function require_csrf(): void {
    if (bearer_token() !== null) return;
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!$sent || !hash_equals($_SESSION['csrf'] ?? '', $sent)) json_response(['error' => 'CSRF validation failed'], 419);
}
function bearer_token(): ?string {
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    return preg_match('/^Bearer ([A-Za-z0-9_-]{40,})$/', $header, $m) ? $m[1] : null;
}
function issue_api_token(int $userId, string $client = 'app'): string {
    global $pdo;
    $token = rtrim(strtr(base64_encode(random_bytes(48)), '+/', '-_'), '=');
    $hash = hash('sha256', $token, true);
    $q = $pdo->prepare('INSERT INTO user_sessions(id_user,token_hash,client_name,expires_at) VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 30 DAY))');
    $q->execute([$userId,$hash,substr($client,0,80)]);
    return $token;
}
function require_user(): int {
    global $pdo;
    $token = bearer_token();
    if ($token !== null) {
        $hash = hash('sha256', $token, true);
        $q = $pdo->prepare('SELECT id_user FROM user_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP()');
        $q->execute([$hash]); $id = $q->fetchColumn();
        if (!$id) json_response(['error'=>'Token tidak valid atau sudah kedaluwarsa'],401);
        $GLOBALS['tempo_token_hash'] = $hash;
        return (int)$id;
    }
    if (empty($_SESSION['id_user'])) json_response(['error' => 'Silakan login'], 401);
    return (int)$_SESSION['id_user'];
}
function note_encrypt(?string $value): ?string {
    global $app;
    if ($value === null || $value === '') return null;
    $key = $app['encryption_key'];
    if (!$key) throw new RuntimeException('TEMPO_ENCRYPTION_KEY belum dikonfigurasi');
    $rawKey = base64_decode($key, true);
    if ($rawKey === false || strlen($rawKey) !== 32) throw new RuntimeException('Kunci enkripsi harus base64 dari 32 byte acak');
    $iv = random_bytes(12); $tag = '';
    $cipher = openssl_encrypt($value, 'aes-256-gcm', $rawKey, OPENSSL_RAW_DATA, $iv, $tag);
    return 'v1:' . base64_encode($iv . $tag . $cipher);
}
function note_decrypt(?string $value): ?string {
    global $app;
    if ($value === null || $value === '') return null;
    if (strpos($value, 'v1:') !== 0) return $value; // allows legacy plaintext rows during migration
    $rawKey = base64_decode($app['encryption_key'], true);
    $packed = base64_decode(substr($value, 3), true);
    if ($rawKey === false || strlen($rawKey) !== 32 || $packed === false || strlen($packed) < 28) {
        throw new RuntimeException('Kunci atau data enkripsi tidak valid');
    }
    $plain = openssl_decrypt(substr($packed, 28), 'aes-256-gcm', $rawKey, OPENSSL_RAW_DATA, substr($packed, 0, 12), substr($packed, 12, 16));
    if ($plain === false) throw new RuntimeException('Catatan tidak dapat didekripsi');
    return $plain;
}
