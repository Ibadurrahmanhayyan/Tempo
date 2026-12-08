<?php
return [
    'session_name' => 'TEMPOSESSID',
    'session_lifetime' => 60 * 60 * 24 * 14,
    'important_days_max' => 365,
    // Generate with: php -r "echo base64_encode(random_bytes(32));"
    'encryption_key' => getenv('TEMPO_ENCRYPTION_KEY') ?: '',
];
