FROM debian:12-slim

ARG APP_VERSION="dev"
ARG APP_REVISION="unknown"
ARG APP_SOURCE="https://github.com/bctjo/docker-clash"
LABEL org.opencontainers.image.version=$APP_VERSION \
      org.opencontainers.image.revision=$APP_REVISION \
      org.opencontainers.image.source=$APP_SOURCE
ARG TARGETARCH
ARG MIHOMO_REPO="MetaCubeX/mihomo"
ARG MIHOMO_VERSION=""

# Optional mirror for local builds; official Debian repositories work on CI.
ARG APT_MIRROR=""
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s@deb.debian.org@${APT_MIRROR}@g; s@security.debian.org@${APT_MIRROR}@g" /etc/apt/sources.list.d/debian.sources; \
    fi && \
    apt-get -o Acquire::Retries=3 update && \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        jq \
        nginx \
        openssl \
        tzdata \
        python3 \
        python3-yaml && \
    rm -f /etc/nginx/sites-enabled/default && \
    rm -rf /var/lib/apt/lists/*

# 使用仓库追踪版本（可被 --build-arg MIHOMO_VERSION 覆盖）
COPY core/mihomo-version.txt /tmp/mihomo-version.txt

# mihomo 内核（构建时按架构下载，命名为 clash，entrypoint 无需改）
RUN set -eux; \
    tag="${MIHOMO_VERSION}"; \
    if [ -z "$tag" ]; then \
      tag="$(tr -d '[:space:]' </tmp/mihomo-version.txt)"; \
    fi; \
    if [ -z "$tag" ]; then \
      echo "MIHOMO_VERSION is empty and core/mihomo-version.txt has no version" >&2; \
      exit 1; \
    fi; \
    case "$TARGETARCH" in \
      amd64) asset="mihomo-linux-amd64-compatible-${tag}.gz" ;; \
      arm64) asset="mihomo-linux-arm64-${tag}.gz" ;; \
      *) echo "Unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    url="https://github.com/${MIHOMO_REPO}/releases/download/${tag}/${asset}"; \
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 10 --max-time 180 "$url" -o /tmp/mihomo.gz; \
    gzip -dc /tmp/mihomo.gz > /usr/bin/clash; \
    rm -f /tmp/mihomo.gz /tmp/mihomo-version.txt

# UI（external-ui）
ARG METACUBEXD_REPO="MetaCubeX/metacubexd"
ARG METACUBEXD_REF="gh-pages"
ARG ZASHBOARD_REPO="Zephyruso/zashboard"
ARG ZASHBOARD_REF="gh-pages"
ARG YACD_REPO="MetaCubeX/Yacd-meta"
ARG YACD_REF="gh-pages"

RUN set -eux; \
    mkdir -p /opt/ui/metacubexd /opt/ui/zashboard /opt/ui/yacd /opt/portal; \
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 10 --max-time 180 "https://codeload.github.com/${METACUBEXD_REPO}/tar.gz/refs/heads/${METACUBEXD_REF}" -o /tmp/ui.tar.gz; \
    tar -xzf /tmp/ui.tar.gz -C /opt/ui/metacubexd --strip-components=1; \
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 10 --max-time 180 "https://codeload.github.com/${ZASHBOARD_REPO}/tar.gz/refs/heads/${ZASHBOARD_REF}" -o /tmp/ui.tar.gz; \
    tar -xzf /tmp/ui.tar.gz -C /opt/ui/zashboard --strip-components=1; \
    curl -fsSL --retry 3 --retry-delay 2 --connect-timeout 10 --max-time 180 "https://codeload.github.com/${YACD_REPO}/tar.gz/refs/heads/${YACD_REF}" -o /tmp/ui.tar.gz; \
    tar -xzf /tmp/ui.tar.gz -C /opt/ui/yacd --strip-components=1; \
    rm -f /tmp/ui.tar.gz; \
    BUILD_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; \
    VERSION_OUT="$APP_VERSION"; \
    REVISION_OUT="$APP_REVISION"; \
    [ "$VERSION_OUT" = "dev" ] && VERSION_OUT="dev-${BUILD_AT}"; \
    [ "$REVISION_OUT" = "unknown" ] && REVISION_OUT=""; \
    jq -n --arg version "$VERSION_OUT" --arg revision "$REVISION_OUT" --arg source "$APP_SOURCE" --arg builtAt "$BUILD_AT" \
      '{version:$version,revision:$revision,source:$source,builtAt:$builtAt}' > /opt/portal/project-version.json

# 构建阶段预置 geodata，供弱网首启兜底
RUN set -eux; \
    mkdir -p /opt/geodata; \
    download_geodata() { \
      target="$1"; shift; \
      for url in "$@"; do \
        [ -n "$url" ] || continue; \
        if curl -fsSL --retry 2 --retry-delay 2 --connect-timeout 10 --max-time 180 "$url" -o "${target}.tmp"; then \
          if [ -s "${target}.tmp" ]; then \
            mv "${target}.tmp" "$target"; \
            return 0; \
          fi; \
          rm -f "${target}.tmp"; \
        fi; \
      done; \
      rm -f "${target}.tmp"; \
      return 1; \
    }; \
    download_geodata /opt/geodata/Country.mmdb \
      "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb" \
      "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/country.mmdb" \
      "https://github.com/MetaCubeX/meta-rules-dat/releases/latest/download/country.mmdb"; \
    download_geodata /opt/geodata/GeoSite.dat \
      "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geosite.dat" \
      "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geosite.dat" \
      "https://github.com/MetaCubeX/meta-rules-dat/releases/latest/download/geosite.dat"; \
    download_geodata /opt/geodata/GeoIP.dat \
      "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat" \
      "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/release/geoip.dat" \
      "https://github.com/MetaCubeX/meta-rules-dat/releases/latest/download/geoip.dat"

# 快捷入口页面
COPY portal/index.html /opt/portal/index.html
COPY portal/index.js portal/setup.css portal/setup.js /opt/portal/
COPY portal/vendor /opt/portal/vendor
COPY nginx/portal.conf /etc/nginx/conf.d/portal.conf

RUN chown -R www-data:www-data /opt/portal && chmod 775 /opt/portal

# 启动脚本
COPY entrypoint.sh /entrypoint.sh
COPY config.yaml.template /opt/builtin-rules.yaml
COPY scripts/config_tool.py /opt/scripts/config_tool.py
COPY scripts/password_tool.py /opt/scripts/password_tool.py
COPY scripts/subscription_upload.py /opt/scripts/subscription_upload.py
COPY scripts/healthcheck.sh /opt/scripts/healthcheck.sh
COPY scripts/latency_tasks.sh /opt/scripts/latency_tasks.sh
COPY scripts/connectivity_probe.sh /opt/scripts/connectivity_probe.sh
COPY scripts/proxy_connectivity_probe.sh /opt/scripts/proxy_connectivity_probe.sh

RUN chmod +x /usr/bin/clash /entrypoint.sh /opt/scripts/connectivity_probe.sh /opt/scripts/proxy_connectivity_probe.sh

WORKDIR /root/.config/clash
HEALTHCHECK --interval=30s --timeout=15s --start-period=120s --retries=3 CMD ["bash", "/opt/scripts/healthcheck.sh"]
ENTRYPOINT ["/entrypoint.sh"]
