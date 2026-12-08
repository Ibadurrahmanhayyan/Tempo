# Tempo — Personal Reminder App

A simple app that helps you remember important things

## Features

- **Reminders**: Add, edit, mark done, extend deadlines
- **Categories**: Organize reminders with custom categories
- **Important view**: Auto-filters reminders nearing deadline (configurable threshold)
- **Dark/Light/System theme**: Persisted per user in localStorage
- **Responsive sidebar navigation**: Fixed on desktop, bottom bar on mobile
- **Session-based auth**: Secure login/register with CSRF protection
- **Encrypted notes**: Main/short notes encrypted at rest (AES-256-GCM)

## Stack

| Layer          | Technology                                   |
| -------------- | -------------------------------------------- |
| Frontend       | HTML, Tailwind CSS v4, Vanilla JavaScript    |
| Backend        | PHP 7.4+, MySQL/MariaDB, PDO                 |
| Authentication | PHP Sessions, CSRF Protection, password_hash |
| Build Tools    | Node.js, npm, Tailwind CSS CLI               |

> **Note**: PHP 7.4+ required.

## Project Structure

```
Tempo_Website_Project/
├── api/
│   └── index.php
├── app/
│   └── bootstrap.php
├── config/
│   ├── app.example.php
│   ├── database.example.php
│   ├── app.php            # Local (ignored)
│   └── database.php       # Local (ignored)
├── database/
│   └── tempo_schema.sql
├── design/
├── src/
│   ├── main.js
│   ├── index.css
│   ├── output.css         # Built (ignored)
│   └── utils/
│       └── tempoUtils.js
├── index.php
├── package.json
├── package-lock.json
├── tailwind.config.js
├── .gitignore
└── README.md
```

## Requirements

- PHP 7.4+ with PDO MySQL and OpenSSL extensions
- MySQL 5.7+ or compatible MariaDB version
- Node.js and npm
- Apache or Nginx

## Quick Start

### 1. Clone repository

```bash
git clone https://github.com/Ibadurrahmanhayyan/Tempo.git
cd Tempo
```

### 2. Install dependencies

```bash
npm install
```

### 3. Build CSS

```bash
npm run build:css
# For development with auto-rebuild:
npm run watch:css
```

### 4. Copy configuration templates

```bash
# Windows CMD:
copy config\app.example.php config\app.php
copy config\database.example.php config\database.php

# PowerShell / Linux / macOS:
cp config/app.example.php config/app.php
cp config/database.example.php config/database.php
```

### 5. Edit configuration files

**config/app.php** — generate encryption key first:

```bash
php -r "echo base64_encode(random_bytes(32));"
```

Then fill in **one of two ways**:

**Option A: Direct value in config/app.php** (simpler for local dev)

```php
return [
    'session_name' => 'TEMPOWEBSITESESSID',
    'session_lifetime' => 1209600, // 14 days
    'important_days_max' => 365,
    'encryption_key' => 'PASTE_GENERATED_KEY_HERE',
];
```

**Option B: Environment variable** (recommended for production/shared servers)

```php
// config/app.php (template already has this)
'encryption_key' => getenv('TEMPO_ENCRYPTION_KEY') ?: '',
```

Then set the environment variable `TEMPO_ENCRYPTION_KEY` in your server configuration or deployment environment. A `.env` file only works if your application explicitly loads it.

```bash
TEMPO_ENCRYPTION_KEY=your_generated_base64_key_here
```

> ⚠️ **Critical**: The encryption key must be a valid 32-byte Base64 string. Never use the placeholder. Never commit the real key to GitHub.
>
> **Shared database requirement**: All installations accessing the same database **must use the identical encryption key**. If different keys are used, notes encrypted by one installation become permanently unreadable by others. Generate the key **once**, store it securely, and reuse it across all deployments sharing that database.

**config/database.php** — adjust if needed:

```php
return [
    'host' => '127.0.0.1',
    'port' => 3306,
    'database' => 'tempo',
    'username' => 'root',
    'password' => '', // XAMPP default: empty
];
```

### 6. Import database

The SQL file (`database/tempo_schema.sql`) creates the database automatically.

**Option A: phpMyAdmin (XAMPP)**

1. Start **Apache** and **MySQL** in XAMPP Control Panel
2. Open `http://localhost/phpmyadmin`
3. Click **Import** → Choose `database/tempo_schema.sql` → **Go**

**Option B: MySQL CLI**

```bash
mysql -u root -p < database/tempo_schema.sql
```

This creates:

- `users` table
- `user_settings` (important_days threshold, timezone)
- `categories` (with protected default "Umum")
- `reminders` (encrypted notes, status: active/done/deleted)
- `user_sessions` (for API tokens)

### 7. Run the app

**XAMPP**: Place folder in `htdocs/` → `http://localhost/Tempo_Website_Project/`

**Apache/Nginx**: Point document root to `Tempo_Website_Project/`

**PHP built-in server** (dev only):

```bash
php -S localhost:8000
```

Open `http://localhost:8000`

## npm Scripts

| Command             | Description                 |
| ------------------- | --------------------------- |
| `npm run build:css` | Production build (minified) |
| `npm run watch:css` | Watch mode for development  |

## Configuration

### App settings (`config/app.php`)

| Key                  | Description                                           |
| -------------------- | ----------------------------------------------------- |
| `session_name`       | Cookie name for session (`TEMPOWEBSITESESSID`)        |
| `session_lifetime`   | Session TTL in seconds (default 1209600 = 14 days)    |
| `important_days_max` | Max days for "Important" threshold (default 365)      |
| `encryption_key`     | **Required** — 32-byte base64 key for note encryption |

### Database (`config/database.php`)

Standard PDO MySQL connection params.

## Theme System

- **Storage**: `localStorage` keyed by user email (`tempo-theme:user@email`)
- **Options**: `system` (default), `light`, `dark`
- **Implementation**: `data-theme="dark"` on `<html>` + Tailwind `dark:` variants
- **CSS**: Custom properties in `src/index.css` override Tailwind colors for dark mode

> Theme preference is stored in browser localStorage per user, not in the database.

## Timezone Handling

- **PHP timezone**: Set to UTC in `app/bootstrap.php` (`date_default_timezone_set('UTC')`)
- **Database**: `user_settings.timezone` stores user preference (default `Asia/Jakarta`)
- **API**: Returns timezone in settings GET, but frontend currently does not apply it for display
- **Deadlines**: Stored as local datetime strings; converted to UTC for storage, back to local for display

> Timestamps in database are UTC. User timezone preference is stored but not yet used for date/time presentation in the UI.

## API Endpoints

All via `api/index.php?action=...`

| Action       | Method                | Auth | Description                                      |
| ------------ | --------------------- | ---- | ------------------------------------------------ |
| `csrf`       | GET                   | No   | Get CSRF token                                   |
| `register`   | POST                  | No   | Create account (name, email, password ≥10 chars) |
| `login`      | POST                  | No   | Start session (returns user + CSRF token)        |
| `logout`     | POST                  | Yes  | Destroy session + revoke API token               |
| `me`         | GET                   | Yes  | Current user info (name, email, CSRF token)      |
| `settings`   | GET/PUT               | Yes  | Get/update important_days & timezone             |
| `categories` | GET/POST/PATCH/DELETE | Yes  | CRUD categories (default "Umum" protected)       |
| `reminders`  | GET/POST/PATCH/DELETE | Yes  | CRUD reminders + actions (done, extend)          |

- **Reminders GET** returns: `{ reminders, important, important_days }`
- **Reminders PATCH** actions: `done` (mark complete), `extend` (new deadline)
- **Categories DELETE** moves reminders to "Umum"

## Security Notes

- All state-changing endpoints require valid CSRF token (`X-CSRF-Token` header)
- Passwords: `password_hash()` / `password_verify()`
- Notes encrypted with `openssl_encrypt` (AES-256-GCM) using `encryption_key`
- SQL via prepared statements (PDO)
- Sessions: `session_regenerate_id(true)` on login, `httponly` cookies, `SameSite=Lax`
- PHP timezone: UTC (set in bootstrap.php)
