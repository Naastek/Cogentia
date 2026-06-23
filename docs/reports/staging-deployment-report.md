# 凝识预发部署报告

日期：2026-06-17

公司名：凝识
系统名：凝识零售业务操作系统

## 交付内容

- `frontend/Dockerfile`：Vite 构建，Nginx 静态服务。
- `frontend/nginx.conf`：前端路由 fallback，`/api` 代理到后端，`/health` 转发到后端健康检查。
- `backend/Dockerfile`：Node 25 运行编译后的 Express 服务。
- `docker-compose.staging.yml`：单机 Compose，前端 + 后端 + SQLite volume。
- `.env.example`、`frontend/.env.staging.example`、`backend/.env.staging.example`：仅占位，不含真实密钥。
- `scripts/staging-build.sh`、`scripts/staging-up.sh`、`scripts/staging-down.sh`、`scripts/backup-sqlite.sh`。
- 根 `README.md` 已更新为中文部署说明；共享服务器真实资源信息已迁出仓库，统一读取 `/Users/junyu/DevProjects/SC Server Info/tencent cloud 1`。

## 启动流程

```bash
cp .env.example .env
# 编辑 .env，替换 AUTH_SECRET / CORS_ORIGIN
bash scripts/staging-up.sh
```

共享服务器部署时，不在仓库内复制真实 SSH、端口、路径或公网地址；使用共享目录下的 `server-access.md` 与 `cogentia/` 运维文件。

默认访问：

- 前端：`http://服务器:8080`
- 健康检查：`http://服务器:8080/health`
- 后端容器内健康检查：`http://127.0.0.1:8787/health`

## 数据持久化

- Compose volume：`sqlite-data`
- 容器内 DB：`/data/staging.sqlite`
- 本地开发 DB：`backend/data/staging.sqlite`
- 本地开发备份脚本：`bash scripts/backup-sqlite.sh`

## 验证记录

- `docker compose -f docker-compose.staging.yml config`：通过，需提供 `AUTH_SECRET`。
- `docker compose build`：本机 Docker daemon 未运行，无法执行构建；Compose 文件已通过配置校验。
- `bash scripts/check-all.sh`：通过。

## 安全与运维注意

- `.env` 和 `.env.*` 默认忽略，示例文件显式保留。
- 不提交真实 `AUTH_SECRET`。
- 不连接真实第三方 API。
- 预发 SQLite 需要定期备份，更新部署前建议先备份。
