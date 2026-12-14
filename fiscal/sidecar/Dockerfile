FROM php:8.3-cli

# ext-soap exige libxml dev no build; o resto vem no core ou via docker-php-ext-install.
#
# `libonig-dev` é o que o `mbstring` linka, e ele NÃO vem na imagem. Sem esta
# linha o build morre em `Package 'oniguruma', required by 'virtual:world', not
# found` — que é como este Dockerfile quebrado apareceu pela primeira vez: ele
# NUNCA foi construído, então o nome do pacote nunca teve chance de ser conferido.
# Medido nesta máquina: `php:8.3-cli` é Debian 13 (trixie) e `libonig-dev` está
# disponível (`6.9.9-1+b1`).
RUN apt-get update && apt-get install -y \
    libxml2-dev \
    libzip-dev \
    libonig-dev \
    libpng-dev \
    libjpeg-dev \
    libwebp-dev \
    unzip \
  && docker-php-ext-configure gd --with-jpeg --with-webp \
  && docker-php-ext-install -j$(nproc) soap mbstring dom xml zip gd bcmath \
  && apt-get clean && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /app
# `composer.lock` é versionado DE PROPÓSITO: o `sped-nfe` está pinado por
# commit (`dev-master#65f45b2599c2`), porque não existe release com `gTribSN`/
# `cAtivSN`/`tpRegimeIBSCBS` (NT 2026.005) e o commit de 05/12/2026 corrige o
# grupo de totais com `vIBSSN` zero (rejeição 1275, 6ª faixa do Anexo I).
# Sem lock, o `composer install` resolveria `dev-master` de novo a cada build e
# o XML mudaria sem ninguém tocar no código.
COPY composer.json composer.lock ./
RUN composer install --no-dev --prefer-dist --no-interaction

COPY public/ ./public/
COPY src/ ./src/

# ─── OpenSSL: o certificado A1 legado precisa do provedor `legacy` ──────────
#
# Uma parte das ACs brasileiras cifra o PKCS#12 do A1 com RC2-40-CBC, que no
# OpenSSL 3 saiu do provedor padrão. Sem carregar o `legacy`, o PHP falha ao
# abrir o certificado com `digital envelope routines::unsupported` — e a nota
# morre com "Impossivel ler o certificado", mesmo com o arquivo no volume e a
# senha certa. O comentário completo está em `openssl-legacy.cnf`.
#
# Vai na IMAGEM, e não no compose: é assim que a correção chega em quem já
# instalou, sem pedir edição de arquivo na VPS (doutrina de packaging).
COPY openssl-legacy.cnf /etc/ssl/nexus-openssl.cnf
ENV OPENSSL_CONF=/etc/ssl/nexus-openssl.cnf

# /certs é VOLUME do operador (o .pfx A1 entra por SCP, nunca por upload web).
VOLUME ["/certs"]

EXPOSE 8080
CMD ["php", "-S", "0.0.0.0:8080", "-t", "public"]
