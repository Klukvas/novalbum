#!/bin/bash
# First start of an empty Ubuntu 24.04 server, as root:  ssh root@ADDRESS bash -s < infra/server-init.sh
# Also works as a cloud-init script where the host offers that. Safe to repeat.
set -euo pipefail
# Password sign-in is switched off below. Without a key in place that would lock the owner out, so stop first.
[ -s /root/.ssh/authorized_keys ] || { echo "no SSH key in /root/.ssh/authorized_keys: add one with ssh-copy-id, then run this again" >&2; exit 1; }
# Read whole before it runs: over ssh the script is the standard input, and an installer could swallow the rest of it.
{
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl git ufw fail2ban unattended-upgrades
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
# Keys only: passwords are what bots try first.
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/00-keys-only.conf
systemctl reload ssh || true
ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp; ufw --force enable
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
# Room for a build on top of the running site.
[ -f /swapfile ] || { fallocate -l 4G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile; echo '/swapfile none swap sw 0 0' >> /etc/fstab; }
echo 'vm.swappiness=10' > /etc/sysctl.d/60-swap.conf; sysctl --system >/dev/null
# GitHub Actions signs in as this user. Membership in docker equals root rights, so its key opens the whole server.
id deploy >/dev/null 2>&1 || useradd -m -s /bin/bash deploy
usermod -aG docker deploy; install -d -o deploy -g deploy -m 750 /opt/qr-album; install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
echo "server is ready"
} < /dev/null
