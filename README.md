# Clash Meta Docker

用 Docker Compose 在 NAS 或服务器上运行 Mihomo（Clash Meta）。打开 **Clash Portal** 就能导入订阅、切换配置、查看连接状态，并使用内置的 Metacubexd、Yacd 和 Zashboard。

[快速开始](#快速开始) · [日常使用](#日常使用) · [升级与备份](#升级与备份) · [常见问题](#常见问题) · [更新日志](CHANGELOG.md)

![Clash Portal 控制台](screenshots/portal-desktop-light.png)

## 快速开始

准备好 Docker Compose，以及一份 **Clash YAML 格式的订阅链接或本地文件**。发布镜像支持 Linux 的 amd64 和 arm64，无需自行构建。

### 1. 启动

在 NAS 或服务器上新建一个部署目录，把下面的内容保存为 `docker-compose.yml`。不需要安装 Git 或下载源码。

```yaml
services:
  clash:
    image: ghcr.nju.edu.cn/bctjo/docker-clash:latest
    container_name: clash
    restart: unless-stopped
    volumes:
      - ./data:/root/.config/clash
    ports:
      - "9090:9090"
      - "7890:7890"
      - "7891:7891"
      - "7892:7892"
      - "7893:7893"
    networks:
      - clash_net
    dns:
      - 223.5.5.5
      - 119.29.29.29
    environment:
      PORTAL_ADMIN_USERNAME: "${PORTAL_ADMIN_USERNAME:-}"
      PORTAL_ADMIN_KEY: "${PORTAL_ADMIN_KEY:-}"
      CLASH_SECRET: "${CLASH_SECRET:-}"
      DASH_BIND_ADDRESS: "${DASH_BIND_ADDRESS:-127.0.0.1}"
      SUBSCR_URLS: "${SUBSCR_URLS:-}"
      SUBSCR_UA: "${SUBSCR_UA:-}"
      GEODATA_AUTO_UPDATE: "true"

networks:
  clash_net:
    driver: bridge
    enable_ipv6: false
```

在保存文件的目录执行：

```bash
docker compose up -d
```

也可以直接下载仓库的 [docker-compose.yml](docker-compose.yml)。默认使用 GHCR 镜像站；如果想从 GHCR 直接拉取，把 `image` 改为 `ghcr.io/bctjo/docker-clash:latest`。

### 2. 初始化

打开 <http://localhost:9090>。如果 Docker 跑在 NAS 或另一台服务器上，把 `localhost` 换成那台机器的局域网 IP。

设置管理员用户名和密码，选择 **订阅链接** 或 **本地 YAML**，点击 **校验并启用**。只有节点、没有规则的订阅，勾选 **使用内置规则模板**。本地文件支持 UTF-8 编码的 `.yaml` 和 `.yml`，最大 16 MiB。

### 3. 连接

在 **面板入口** 选一个 Web 面板即可。要让其他设备使用代理，在客户端填写部署主机的局域网 IP 和对应端口：

| 默认端口 | 用途 |
| --- | --- |
| `9090` | Portal 和内置 Web 面板 |
| `7893` | Mixed 代理，支持 HTTP 和 SOCKS5 |
| `7890` / `7891` | 单独的 HTTP / SOCKS5 代理端口 |

首次初始化请在可信网络里完成。代理端口不要直接开放到公网；需要共享时，在 **设置 → 代理认证** 启用代理用户名和密码。这与 Portal 登录账号是两回事。

## 日常使用

- **切换订阅：** 打开 **订阅**，导入链接或上传 YAML，选择 **设为当前** 后保存。
- **更新订阅：** 链接订阅点 **更新订阅**，也可以在 **设置 → 订阅更新** 开启定时更新。本地 YAML 则用 **替换文件**。
- **订阅 UA：** 首次导入链接时，或在 **设置 → 订阅更新 → 订阅 UA** 中选择预设，默认为 `ClashMeta`。所有链接在校验、手动更新和定时更新时共用此值。要自定义 UA，请设置环境变量 `SUBSCR_UA` 并重建容器。该变量非空时，下拉框显示实际使用的值并锁定，其他设置仍可保存。清空该变量并重建容器后，恢复上次保存的预设。
- **检查连接：** 在 **连接延时检测** 选择 **容器直连** 或 **代理规则**，再点 **重新检测**。两种检测都从容器发起，不是浏览器本机测速。

[查看更多界面截图](screenshots/)

## 升级与备份

先备份部署目录中的 `data/`，再在同一目录执行：

```bash
docker compose pull
docker compose up -d
```

`data/` 保存账号、订阅和配置。迁移时保留整个目录，备份不要公开分享。

## 常见问题

- **打不开 Portal？** 先确认地址和 `9090` 端口，再执行 `docker compose ps` 和 `docker compose logs --tail=100 clash` 查看容器状态。
- **订阅校验失败？** 确认部署主机能下载订阅，且返回内容是 Clash YAML。只有节点列表时启用内置规则模板；节点 URI 或 Base64 列表不能直接导入。
- **通过 HTTPS 反代后，面板的连接或日志不刷新？** 将反代指向部署主机的 `9090`，开启 WebSocket 转发，再从 Portal 重新进入面板。不需要额外开放 Mihomo 的管理端口。
