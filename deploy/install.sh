#!/usr/bin/env bash
# Установка/обновление ИТД Cinema на Debian/Ubuntu. Запускать от root из каталога с исходниками:
#   DOMAIN=cino-itd.191.44.60.211.sslip.io bash deploy/install.sh
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

DOMAIN="${DOMAIN:-cino-itd.191.44.60.211.sslip.io}"
SELF_ORIGIN="${SELF_ORIGIN:-https://${DOMAIN}:8443}"
ORIGIN="${SELF_ORIGIN}"
FRONTEND_ORIGIN="${FRONTEND_ORIGIN:-https://itd-cinema.onrender.com}"
FRONTEND_ORIGIN="${FRONTEND_ORIGIN%/}"
PAGES_ORIGIN="${PAGES_ORIGIN:-https://thebreakhikita.github.io}"
PAGES_ORIGIN="${PAGES_ORIGIN%/}"
CORS_ORIGINS="${CORS_ORIGINS:-${FRONTEND_ORIGIN},https://${DOMAIN},${PAGES_ORIGIN}}"
APP_DIR="/opt/itd-cinema"
DATA_DIR="/var/lib/itd-cinema"
ETC_DIR="/etc/itd-cinema"
SERVICE_USER="itdcinema"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "ОШИБКА: некорректный DOMAIN: $DOMAIN" >&2; exit 1; }

log() { printf '\n==> %s\n' "$*"; }
warn() { printf 'ВНИМАНИЕ: %s\n' "$*" >&2; }
fail() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "запустите скрипт от root"
command -v apt-get >/dev/null 2>&1 || fail "поддерживаются Debian/Ubuntu (нужен apt-get)"
command -v systemctl >/dev/null 2>&1 || fail "нужен systemd"

if command -v ss >/dev/null 2>&1; then
    if ss -ltn '( sport = :80 or sport = :443 )' | grep -q LISTEN; then
        if ! systemctl is-active --quiet caddy 2>/dev/null; then
            ss -ltnp '( sport = :80 or sport = :443 )' || true
            fail "порты 80/443 заняты другим сервисом. Остановите его или настройте прокси вручную."
        fi
    fi
fi

log "Настройка сети APT (IPv6/IPv4)"
if [ "${APT_FORCE_IPV6:-0}" = "1" ] && apt-get -o Acquire::ForceIPv6=true -o Acquire::http::Timeout=8 -o Acquire::Retries=0 update -y >/dev/null 2>&1; then
    printf 'Acquire::ForceIPv6 true;\n' > /etc/apt/apt.conf.d/99itd-force-ipv6
    echo "APT работает через IPv6."
else
    rm -f /etc/apt/apt.conf.d/99itd-force-ipv6
    apt-get update -y
    echo "APT работает через IPv4/авто."
fi

log "Базовые пакеты"
apt-get install -y --no-install-recommends \
    ca-certificates curl gnupg ffmpeg python3 python3-venv sqlite3 rsync openssl xz-utils apt-transport-https build-essential

log "Node.js 20+"
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
    NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
    if [ "${NODE_MAJOR:-0}" -ge 20 ]; then NEED_NODE=0; fi
fi
if [ "${NEED_NODE}" -eq 1 ]; then
    if ! (curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs); then
        warn "NodeSource недоступен, ставлю официальный архив Node.js 22.16.0"
        case "$(uname -m)" in
            x86_64) NODE_ARCH="x64" ;;
            aarch64) NODE_ARCH="arm64" ;;
            armv7l) NODE_ARCH="armv7l" ;;
            *) fail "неизвестная архитектура $(uname -m)" ;;
        esac
        NODE_VER="22.16.0"
        curl -fsSL --retry 3 "https://nodejs.org/dist/v${NODE_VER}/node-v${NODE_VER}-linux-${NODE_ARCH}.tar.xz" -o /tmp/node.tar.xz
        tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
        rm -f /tmp/node.tar.xz
    fi
fi
NODE_BIN="$(command -v node)"
NEED_NODE=0
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 20 ? 0 : 1)" || fail "нужен Node.js 20 или новее"
if [ "$NODE_BIN" != "/usr/bin/node" ]; then ln -sf "$NODE_BIN" /usr/bin/node; fi

log "yt-dlp"
if ! command -v yt-dlp >/dev/null 2>&1; then
    rm -f /usr/local/bin/yt-dlp
    if python3 -m venv /opt/yt-dlp-venv && /opt/yt-dlp-venv/bin/pip install --disable-pip-version-check -q yt-dlp; then
        ln -sf /opt/yt-dlp-venv/bin/yt-dlp /usr/local/bin/yt-dlp
    else
        warn "pip недоступен, пробую standalone yt-dlp с GitHub"
        curl -fL --retry 2 --max-time 90 -o /usr/local/bin/yt-dlp \
            "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" \
            || fail "не удалось установить yt-dlp"
        chmod 755 /usr/local/bin/yt-dlp
    fi
fi
command -v yt-dlp >/dev/null 2>&1 || fail "yt-dlp не установлен"
echo "Node: $(node --version), ffmpeg: $(ffmpeg -version | head -n1 | cut -d' ' -f1-3), yt-dlp: $(yt-dlp --version)"

log "Caddy"
if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y --no-install-recommends debian-keyring debian-archive-keyring
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
    apt-get install -y caddy
fi
command -v caddy >/dev/null 2>&1 || fail "Caddy не установлен"

log "Пользователь и каталоги"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi
mkdir -p "$APP_DIR" "$DATA_DIR/media" "$DATA_DIR/work" "$DATA_DIR/backups" "$ETC_DIR"
install -d -m 755 /var/log/caddy
if id -u caddy >/dev/null 2>&1; then
    chown caddy:caddy /var/log/caddy
    usermod -aG "$SERVICE_USER" caddy
fi

log "Копирование кода в $APP_DIR"
rsync -a --delete \
    --exclude 'node_modules' --exclude '.git' --exclude 'data' --exclude '.env' --exclude '*.log' \
    "$REPO_DIR"/ "$APP_DIR"/
chown -R root:root "$APP_DIR"
find "$APP_DIR" -type d -exec chmod 755 {} +
find "$APP_DIR" -type f -exec chmod 644 {} +
chmod 755 "$APP_DIR"/deploy/*.sh "$APP_DIR"/scripts/*.js 2>/dev/null || true

log "Установка npm-зависимостей"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund

log "Файл окружения"
NEW_ADMIN_PASSWORD=""
if [ ! -f "$ETC_DIR/env" ]; then
    NEW_ADMIN_PASSWORD="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 24 || true)"
    if [ "${#NEW_ADMIN_PASSWORD}" -lt 20 ]; then
        NEW_ADMIN_PASSWORD="$(openssl rand -hex 12)"
    fi
    FREE_MB="$(df -Pm "$DATA_DIR" | awk 'NR==2 {print $4}')"
    DISK_RESERVE_MB=2048
    if [ "${FREE_MB:-2048}" -lt 4096 ]; then
        DISK_RESERVE_MB=512
        warn "На разделе с данными свободно ${FREE_MB} МБ — это мало для фильмов. Установлен резерв MIN_FREE_DISK_MB=512; рекомендуется увеличить диск."
    fi
    cat > "$ETC_DIR/env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
PUBLIC_ORIGIN=${FRONTEND_ORIGIN}
SELF_ORIGIN=${SELF_ORIGIN}
CORS_ORIGINS=${CORS_ORIGINS}
DATA_DIR=${DATA_DIR}
TZ=Europe/Moscow
HOME=${DATA_DIR}
ADMIN_USERNAME=admin
ADMIN_PASSWORD=${NEW_ADMIN_PASSWORD}
MIN_FREE_DISK_MB=${DISK_RESERVE_MB}
EOF
    echo "Создан $ETC_DIR/env с начальным паролем администратора."
else
    if ! grep -q "^SELF_ORIGIN=${ORIGIN}$" "$ETC_DIR/env"; then
        warn "В $ETC_DIR/env проверьте SELF_ORIGIN (сейчас ожидается ${ORIGIN}) и PUBLIC_ORIGIN=${FRONTEND_ORIGIN}."
    fi
    echo "Используется существующий $ETC_DIR/env."
fi
chown root:root "$ETC_DIR/env"
chmod 600 "$ETC_DIR/env"
# Дополнительно разрешаем worker читать cookies-файл, если он лежит в /etc/itd-cinema
if [ -f "$ETC_DIR/yt-dlp-cookies.txt" ]; then
    chown root:"$SERVICE_USER" "$ETC_DIR/yt-dlp-cookies.txt"
    chmod 640 "$ETC_DIR/yt-dlp-cookies.txt"
fi

chown -R "$SERVICE_USER":"$SERVICE_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR" "$DATA_DIR/media" "$DATA_DIR/work" "$DATA_DIR/backups"

log "Systemd-юниты"
install -m 644 "$APP_DIR/deploy/itd-cinema-web.service" /etc/systemd/system/itd-cinema-web.service
install -m 644 "$APP_DIR/deploy/itd-cinema-worker.service" /etc/systemd/system/itd-cinema-worker.service
install -m 755 "$APP_DIR/deploy/itd-cinema-backup.sh" /usr/local/bin/itd-cinema-backup
install -m 644 "$APP_DIR/deploy/itd-cinema-backup.service" /etc/systemd/system/itd-cinema-backup.service
install -m 644 "$APP_DIR/deploy/itd-cinema-backup.timer" /etc/systemd/system/itd-cinema-backup.timer
systemctl daemon-reload
systemctl enable itd-cinema-web itd-cinema-worker itd-cinema-backup.timer >/dev/null
systemctl restart itd-cinema-web
systemctl restart itd-cinema-worker

log "Ожидание запуска web-сервиса"
OK=0
for i in $(seq 1 30); do
    if curl -fsS --max-time 2 http://127.0.0.1:3000/healthz >/dev/null 2>&1; then OK=1; break; fi
    sleep 1
done
if [ "$OK" -ne 1 ]; then
    journalctl -u itd-cinema-web -n 60 --no-pager || true
    fail "web-сервис не ответил на /healthz"
fi

ADMIN_COUNT="$(runuser -u "$SERVICE_USER" -- sqlite3 "$DATA_DIR/cinema.sqlite" 'SELECT COUNT(*) FROM admins;' 2>/dev/null || echo 0)"
if [ "${ADMIN_COUNT:-0}" -ge 1 ]; then
    if [ -n "$NEW_ADMIN_PASSWORD" ]; then
        {
            printf 'URL админки: %s/admin\n' "$ORIGIN"
            printf 'Логин: admin\n'
            printf 'Пароль: %s\n' "$NEW_ADMIN_PASSWORD"
            printf 'Смените пароль в разделе «Настройки» админки.\n'
        } > /root/itd-cinema-admin.txt
        chmod 600 /root/itd-cinema-admin.txt
        echo "Начальные данные администратора сохранены в /root/itd-cinema-admin.txt"
    fi
    if grep -q '^ADMIN_PASSWORD=' "$ETC_DIR/env"; then
        sed -i '/^ADMIN_PASSWORD=/d' "$ETC_DIR/env"
        echo "ADMIN_PASSWORD удалён из $ETC_DIR/env (администратор уже создан в БД)."
    fi
else
    warn "Администратор ещё не создан в БД — проверьте журнал itd-cinema-web."
fi

log "Caddy и HTTPS"
if [ -f /etc/caddy/Caddyfile ] && ! grep -q "$DOMAIN" /etc/caddy/Caddyfile; then
    cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%s)"
fi
sed "s/__DOMAIN__/${DOMAIN}/g" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
if command -v caddy >/dev/null 2>&1; then
    caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || { caddy validate --config /etc/caddy/Caddyfile; fail "Caddyfile не прошёл проверку"; }
fi
if id -u caddy >/dev/null 2>&1; then
    mkdir -p /var/log/caddy
    chown -R caddy:caddy /var/log/caddy
fi
systemctl enable caddy >/dev/null 2>&1 || true
systemctl restart caddy

log "Ожидание HTTPS"
HTTPS_OK=0
for i in $(seq 1 30); do
    if curl -fsS --max-time 5 "${ORIGIN}/healthz" >/dev/null 2>&1; then HTTPS_OK=1; break; fi
    sleep 2
done
if [ "$HTTPS_OK" -eq 1 ]; then
    echo "HTTPS работает: ${ORIGIN}"
else
    warn "HTTPS пока не ответил. Проверьте DNS и журнал: journalctl -u caddy -n 80 --no-pager"
fi

log "Проверка доступа к YouTube с сервера"
if curl -fsS --max-time 10 http://127.0.0.1:3000/healthz >/dev/null 2>&1; then :; fi
if yt-dlp --no-warnings --skip-download --print "%(title)s" "https://www.youtube.com/watch?v=jNQXAC9IVRw" >/tmp/itd-yt-check.txt 2>/tmp/itd-yt-check.err; then
    echo "YouTube доступен: $(head -n1 /tmp/itd-yt-check.txt)"
else
    warn "yt-dlp не смог получить тестовый ролик YouTube. Проверьте доступ сервера к YouTube; при необходимости настройте YTDLP_PROXY или YTDLP_COOKIES_FILE в $ETC_DIR/env."
    tail -n 3 /tmp/itd-yt-check.err >&2 || true
fi
rm -f /tmp/itd-yt-check.txt /tmp/itd-yt-check.err

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow 22/tcp >/dev/null || true
    ufw allow 80/tcp >/dev/null || true
    ufw allow 443/tcp >/dev/null || true
    ufw allow 8443/tcp >/dev/null || true
fi

apt-get clean >/dev/null 2>&1 || true

printf '\nГотово.\nСайт: %s\nАдминка: %s/admin\nЛоги: journalctl -u itd-cinema-web -u itd-cinema-worker -u caddy -f\n' "$ORIGIN" "$ORIGIN"
if [ -f /root/itd-cinema-admin.txt ]; then
    printf 'Данные администратора: /root/itd-cinema-admin.txt\n'
fi
