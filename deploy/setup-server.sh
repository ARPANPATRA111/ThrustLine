#!/usr/bin/env bash
# One-shot setup of a THRUSTLINE game server on a fresh Ubuntu VM from any provider. Installs
# SpacetimeDB as a locked-down service, Caddy for HTTPS/WSS, and the basics of a hardened host.
# Safe to run again. See deploy/README.md for the whole move.
#
# Run on the VM as the login user (it needs sudo):
#   bash setup-server.sh                    # uses <public-ip>.sslip.io as the hostname
#   bash setup-server.sh game.example.com   # or your own domain pointing at the VM
#
# Only the three addresses a player's browser uses are public. Publishing, SQL and logs go to
# 127.0.0.1:3000 through an SSH tunnel (see scripts/publish-cloud.mjs).
set -euo pipefail

DB="${DB:-thrustline}"
SVC=spacetime
SVC_HOME=/var/lib/spacetime
APT="sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=900"
PUBLIC_IP="$(curl -s https://api.ipify.org)"
HOST="${1:-$(echo "$PUBLIC_IP" | tr . -).sslip.io}"
echo "==> Public IP: $PUBLIC_IP   Hostname: $HOST   Database: $DB"

# 1. Swap. SpacetimeDB keeps the database in memory, and the smallest free VMs have 1 GB.
if ! swapon --show | grep -q /swapfile; then
  echo "==> Adding 2 GB of swap"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/90-swap.conf >/dev/null
  sudo sysctl -q -p /etc/sysctl.d/90-swap.conf
fi

# 2. SpacetimeDB under its own system user, with no shell and no access to anything else.
if ! id "$SVC" >/dev/null 2>&1; then
  sudo useradd --system --create-home --home-dir "$SVC_HOME" --shell /usr/sbin/nologin "$SVC"
fi
if [ ! -x "$SVC_HOME/.local/bin/spacetime" ]; then
  echo "==> Installing SpacetimeDB"
  sudo -u "$SVC" -H bash -c 'curl -sSf https://install.spacetimedb.com | sh -s -- --yes'
fi
sudo -u "$SVC" -H "$SVC_HOME/.local/bin/spacetime" --version

echo "==> Creating the spacetimedb service"
sudo tee /etc/systemd/system/spacetimedb.service >/dev/null <<EOF
[Unit]
Description=SpacetimeDB (THRUSTLINE game server)
After=network-online.target
Wants=network-online.target

[Service]
User=$SVC
WorkingDirectory=$SVC_HOME
Environment=HOME=$SVC_HOME
ExecStart=$SVC_HOME/.local/bin/spacetime start --listen-addr 127.0.0.1:3000 --non-interactive
Restart=always
RestartSec=2
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$SVC_HOME
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable spacetimedb >/dev/null
sudo systemctl restart spacetimedb

# 3. Caddy: automatic Let's Encrypt certificate, and a reverse proxy that only lets game traffic in.
if ! command -v caddy >/dev/null 2>&1; then
  echo "==> Installing Caddy"
  $APT update -y
  $APT install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  $APT update -y
  $APT install -y caddy
fi
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
{
  admin off
}

$HOST {
  header {
    Strict-Transport-Security "max-age=31536000"
    X-Content-Type-Options nosniff
    Referrer-Policy no-referrer
    -Server
  }
  request_body {
    max_size 64KB
  }

  @game path /v1/ping /v1/identity/websocket-token /v1/database/$DB/subscribe
  handle @game {
    reverse_proxy 127.0.0.1:3000
  }
  handle {
    respond 404
  }
}
EOF
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null

# 4. Firewall: SSH (rate limited), 80 for the certificate, 443 for players. Everything else is
#    rejected by the image's own last rule.
echo "==> Firewall"
open_rule() { sudo iptables -C INPUT "$@" 2>/dev/null || sudo iptables -I INPUT 1 "$@"; }
open_rule -p tcp -m multiport --dports 80,443 -m conntrack --ctstate NEW -j ACCEPT
if ! sudo iptables -C INPUT -p tcp --dport 22 -m conntrack --ctstate NEW -m recent --update --seconds 60 --hitcount 15 --name ssh -j DROP 2>/dev/null; then
  sudo iptables -I INPUT 1 -p tcp --dport 22 -m conntrack --ctstate NEW -m recent --update --seconds 60 --hitcount 15 --name ssh -j DROP
  sudo iptables -I INPUT 1 -p tcp --dport 22 -m conntrack --ctstate NEW -m recent --set --name ssh
fi
$APT install -y iptables-persistent >/dev/null
sudo netfilter-persistent save >/dev/null

# 5. SSH: keys only, no root, only this login user.
echo "==> SSH"
sudo tee /etc/ssh/sshd_config.d/10-thrustline.conf >/dev/null <<EOF
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
AllowUsers $USER
MaxAuthTries 3
LoginGraceTime 20
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding local
EOF
sudo sshd -t
sudo systemctl reload ssh

# 6. Security updates install themselves; if one needs a reboot, it happens at 22:00 UTC.
echo "==> Automatic security updates"
$APT install -y unattended-upgrades >/dev/null
sudo tee /etc/apt/apt.conf.d/52thrustline >/dev/null <<EOF
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "22:00";
EOF

# 7. A copy of the database every night, the last 7 kept on this disk. This guards against a bad
#    publish, not against losing the VM: keep exporting progress off the machine too.
sudo tee /etc/cron.daily/thrustline-backup >/dev/null <<EOF
#!/bin/sh
set -e
dir=/var/backups/thrustline
mkdir -p "\$dir"
chmod 700 "\$dir"
tar -czf "\$dir/\$(date +%F).tgz" -C $SVC_HOME .local/share/spacetime/data
ls -1t "\$dir"/*.tgz | tail -n +8 | xargs -r rm --
EOF
sudo chmod 755 /etc/cron.daily/thrustline-backup

sudo systemctl restart caddy
sleep 8
echo "==> Checking https://$HOST/v1/ping"
if curl -sf "https://$HOST/v1/ping" >/dev/null; then
  echo "OK: SpacetimeDB is reachable at https://$HOST"
else
  echo "Not reachable yet. Make sure your provider's firewall allows TCP 80 and 443 from anywhere,"
  echo "then run: sudo systemctl restart caddy && curl -v https://$HOST/v1/ping"
fi
echo
echo "Next: follow deploy/README.md from step 2, with https://$HOST as the new server."
